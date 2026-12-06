use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use serde::Serialize;
use tokio::{task::AbortHandle, time::Instant};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::{engine::MaskBitmap, error::ErrorDetail};

/// Where a job is in its life. `done`, `failed` and `cancelled` are final.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Queued,
    Running,
    Done,
    Failed,
    Cancelled,
}

impl JobStatus {
    pub fn is_finished(self) -> bool {
        matches!(self, Self::Done | Self::Failed | Self::Cancelled)
    }
}

struct Record {
    status: JobStatus,
    finished_at: Option<Instant>,
    abort: Option<AbortHandle>,
    result: Option<Arc<MaskBitmap>>,
    failure: Option<ErrorDetail>,
}

/// What a finished job produced: a mask (or nothing, for `noop`), or a plain-language failure.
pub type Outcome = Result<Option<MaskBitmap>, ErrorDetail>;

/// A job as the status endpoint shows it.
#[derive(Debug, Clone)]
pub struct JobInfo {
    pub status: JobStatus,
    /// The mask's size, once the job is done and produced one.
    pub result: Option<(u16, u16)>,
    pub failure: Option<ErrorDetail>,
}

/// The outcome of asking for a job's result.
#[derive(Debug)]
pub enum ResultLookup {
    Ready(Arc<MaskBitmap>),
    /// The job exists but has no result: still running, failed, cancelled, or a `noop`.
    NotAvailable,
    NotFound,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CancelOutcome {
    Cancelled,
    AlreadyFinished,
    NotFound,
}

/// Too many jobs are already active.
#[derive(Debug, PartialEq, Eq)]
pub struct StoreFull;

/// In-memory job lifecycle. Nothing here is persisted. A job is an id and a status, plus, once an
/// engine job has succeeded, its mask (at most 1 MiB), which is forgotten with the job and kept
/// within a total byte budget. The photo itself is never stored: it lives only inside the running
/// work.
#[derive(Clone)]
pub struct JobStore {
    jobs: Arc<Mutex<HashMap<Uuid, Record>>>,
    max_jobs: usize,
    ttl: Duration,
    max_result_bytes: usize,
}

type Jobs = HashMap<Uuid, Record>;

impl JobStore {
    pub fn new(max_jobs: usize, ttl: Duration) -> Self {
        Self {
            jobs: Arc::new(Mutex::new(HashMap::new())),
            max_jobs,
            ttl,
            max_result_bytes: usize::MAX,
        }
    }

    /// Caps the bytes of results kept in memory; the oldest finished jobs make room first.
    pub fn with_result_budget(mut self, max_result_bytes: usize) -> Self {
        self.max_result_bytes = max_result_bytes;
        self
    }

    /// A panic elsewhere must not take the whole service down, so recover a poisoned lock.
    fn lock(&self) -> MutexGuard<'_, Jobs> {
        self.jobs
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn expired(record: &Record, ttl: Duration) -> bool {
        record.finished_at.is_some_and(|at| at.elapsed() >= ttl)
    }

    fn purge_expired(jobs: &mut Jobs, ttl: Duration) {
        jobs.retain(|_, record| !Self::expired(record, ttl));
    }

    /// Starts a job that does nothing for `work`. Exercises the lifecycle with no engine.
    pub fn create_noop(&self, work: Duration) -> Result<Uuid, StoreFull> {
        self.create(async move {
            tokio::time::sleep(work).await;
            Ok(None)
        })
    }

    /// Starts a job running `work`. Only *active* jobs count against the limit; finished ones are
    /// forgotten after the TTL, or sooner if memory needs the room. Cancelling the job drops
    /// `work` at its next await point, which is what stops an in-flight provider call.
    pub fn create<F>(&self, work: F) -> Result<Uuid, StoreFull>
    where
        F: Future<Output = Outcome> + Send + 'static,
    {
        let mut jobs = self.lock();
        Self::purge_expired(&mut jobs, self.ttl);

        let active = jobs.values().filter(|r| !r.status.is_finished()).count();
        if active >= self.max_jobs {
            return Err(StoreFull);
        }
        while jobs.len() >= self.max_jobs {
            match Self::oldest_finished(&jobs, None) {
                Some(id) => {
                    jobs.remove(&id);
                }
                None => break,
            }
        }

        let id = Uuid::new_v4();
        jobs.insert(
            id,
            Record {
                status: JobStatus::Queued,
                finished_at: None,
                abort: None,
                result: None,
                failure: None,
            },
        );

        let store = self.clone();
        let task = tokio::spawn(async move {
            store.start(id);
            let outcome = work.await;
            store.finish(id, outcome);
        });
        if let Some(record) = jobs.get_mut(&id) {
            record.abort = Some(task.abort_handle());
        }
        Ok(id)
    }

    fn oldest_finished(jobs: &Jobs, except: Option<Uuid>) -> Option<Uuid> {
        jobs.iter()
            .filter(|(id, _)| Some(**id) != except)
            .filter_map(|(id, r)| r.finished_at.map(|at| (*id, at)))
            .min_by_key(|(_, at)| *at)
            .map(|(id, _)| id)
    }

    fn start(&self, id: Uuid) {
        if let Some(record) = self.lock().get_mut(&id) {
            if record.status == JobStatus::Queued {
                record.status = JobStatus::Running;
            }
        }
    }

    fn finish(&self, id: Uuid, outcome: Outcome) {
        let mut jobs = self.lock();
        let Some(record) = jobs.get_mut(&id) else {
            return;
        };
        if record.status.is_finished() {
            return;
        }
        match outcome {
            Ok(mask) => {
                record.status = JobStatus::Done;
                record.result = mask.map(Arc::new);
            }
            Err(failure) => {
                record.status = JobStatus::Failed;
                record.failure = Some(failure);
            }
        }
        record.finished_at = Some(Instant::now());
        record.abort = None;
        self.enforce_result_budget(&mut jobs, id);
    }

    /// Forgets the oldest finished jobs until the results fit the budget. The job that just
    /// finished is never the one forgotten.
    fn enforce_result_budget(&self, jobs: &mut Jobs, keep: Uuid) {
        let total = |jobs: &Jobs| -> usize {
            jobs.values()
                .filter_map(|r| r.result.as_ref())
                .map(|m| m.data().len())
                .sum()
        };
        while total(jobs) > self.max_result_bytes {
            let victim = Self::oldest_finished(jobs, Some(keep));
            match victim {
                Some(id) => {
                    jobs.remove(&id);
                }
                None => break,
            }
        }
    }

    fn forget_if_expired(&self, jobs: &mut Jobs, id: Uuid) {
        if jobs.get(&id).is_some_and(|r| Self::expired(r, self.ttl)) {
            jobs.remove(&id);
        }
    }

    pub fn info(&self, id: Uuid) -> Option<JobInfo> {
        let mut jobs = self.lock();
        self.forget_if_expired(&mut jobs, id);
        jobs.get(&id).map(|r| JobInfo {
            status: r.status,
            result: r.result.as_ref().map(|m| (m.width(), m.height())),
            failure: r.failure.clone(),
        })
    }

    pub fn status(&self, id: Uuid) -> Option<JobStatus> {
        self.info(id).map(|info| info.status)
    }

    pub fn result(&self, id: Uuid) -> ResultLookup {
        let mut jobs = self.lock();
        self.forget_if_expired(&mut jobs, id);
        match jobs.get(&id) {
            None => ResultLookup::NotFound,
            Some(record) => match &record.result {
                Some(mask) => ResultLookup::Ready(Arc::clone(mask)),
                None => ResultLookup::NotAvailable,
            },
        }
    }

    pub fn cancel(&self, id: Uuid) -> CancelOutcome {
        let mut jobs = self.lock();
        self.forget_if_expired(&mut jobs, id);
        match jobs.get_mut(&id) {
            None => CancelOutcome::NotFound,
            Some(record) if record.status.is_finished() => CancelOutcome::AlreadyFinished,
            Some(record) => {
                if let Some(handle) = &record.abort {
                    handle.abort();
                }
                record.status = JobStatus::Cancelled;
                record.finished_at = Some(Instant::now());
                CancelOutcome::Cancelled
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    impl JobStore {
        /// Background tasks that are still running. Lets tests prove cancel really stops work.
        fn tasks_in_flight(&self) -> usize {
            self.lock()
                .values()
                .filter(|r| r.abort.as_ref().is_some_and(|handle| !handle.is_finished()))
                .count()
        }
    }

    async fn settle() {
        for _ in 0..5 {
            tokio::task::yield_now().await;
        }
    }

    #[tokio::test(start_paused = true)]
    async fn cancelling_stops_the_underlying_work() {
        let store = JobStore::new(10, Duration::from_secs(60));
        let id = store.create_noop(Duration::from_secs(10)).unwrap();
        settle().await;
        assert_eq!(store.tasks_in_flight(), 1);

        assert_eq!(store.cancel(id), CancelOutcome::Cancelled);
        settle().await;
        assert_eq!(
            store.tasks_in_flight(),
            0,
            "the work must stop, not just be hidden"
        );
        assert_eq!(store.status(id), Some(JobStatus::Cancelled));
    }

    #[tokio::test(start_paused = true)]
    async fn finished_work_leaves_nothing_running() {
        let store = JobStore::new(10, Duration::from_secs(60));
        store.create_noop(Duration::from_millis(100)).unwrap();
        settle().await;
        tokio::time::advance(Duration::from_millis(150)).await;
        settle().await;
        assert_eq!(store.tasks_in_flight(), 0);
    }
}
