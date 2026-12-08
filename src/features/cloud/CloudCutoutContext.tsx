import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createCloudClient } from "@/engine/cloud/client";
import { cloudBaseUrl } from "@/engine/cloud/config";
import { browserConsent } from "@/engine/cloud/consent";
import { CloudError } from "@/engine/cloud/errors";
import { requestSubjectCutout } from "@/engine/cloud/jobRunner";
import { preparePhoto } from "@/engine/cloud/photo";
import { useEditor } from "@/state/editor/EditorContext";
import { cutoutReducer, idleCutout, type CutoutState } from "./cutoutState";

/**
 * - unconfigured: this build has no cloud gateway, so no cloud control is shown at all.
 * - checking: the first reachability check hasn't answered yet.
 * - online / offline: the gateway answered its health check, or didn't.
 */
export type CloudAvailability = "unconfigured" | "checking" | "online" | "offline";

type DialogMode = "ask" | "review";

type CloudCutout = {
  availability: CloudAvailability;
  cutout: CutoutState;
  consented: boolean;
  dialog: DialogMode | null;
  /** Starts a cut-out, asking for consent first if it hasn't been given. */
  selectSubject: () => void;
  /** Stops the running request, and the job on the service. */
  cancel: () => void;
  dismissError: () => void;
  openAbout: () => void;
  closeDialog: () => void;
  /** Records consent, closes the dialog and starts the cut-out. */
  agree: () => void;
  withdraw: () => void;
};

const Ctx = createContext<CloudCutout | null>(null);

/**
 * Holds the cloud "select subject" request for the whole editor, so it carries on when the person
 * switches tools, and ends cleanly (and cancels the job) when they load another photo or leave.
 * A finished cut-out is added as a new area; it never replaces the picture or any edit.
 */
export function CloudCutoutProvider({ children }: { children: ReactNode }) {
  const { state, addCloudMaskLayer } = useEditor();
  const client = useMemo(() => {
    const baseUrl = cloudBaseUrl();
    return baseUrl ? createCloudClient({ baseUrl }) : null;
  }, []);
  const consent = useMemo(() => browserConsent(), []);

  const [availability, setAvailability] = useState<CloudAvailability>(
    client ? "checking" : "unconfigured",
  );
  const [cutout, dispatch] = useReducer(cutoutReducer, idleCutout);
  const [consented, setConsented] = useState(() => consent.has());
  const [dialog, setDialog] = useState<DialogMode | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const sourceRef = useRef(state.source);
  sourceRef.current = state.source;
  const addLayerRef = useRef(addCloudMaskLayer);
  addLayerRef.current = addCloudMaskLayer;

  // Reachability: asked once, and again when the browser says the connection is back or the tab
  // is shown again. Never in the background on a timer.
  useEffect(() => {
    if (!client) return;
    let stopped = false;
    const check = async () => {
      if (navigator.onLine === false) {
        setAvailability("offline");
        return;
      }
      const ok = await client.health();
      if (!stopped) setAvailability(ok ? "online" : "offline");
    };
    void check();
    const onOnline = () => void check();
    const onOffline = () => setAvailability("offline");
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client]);

  // A different photo (or none) means a result would belong to the wrong picture: stop now.
  useEffect(() => {
    controllerRef.current?.abort();
  }, [state.source]);
  useEffect(() => () => controllerRef.current?.abort(), []);

  const run = useCallback(async () => {
    const source = sourceRef.current;
    if (!client || !source || controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    dispatch({ type: "start" });
    try {
      let photo;
      try {
        photo = await preparePhoto(source);
      } catch {
        throw new CloudError("prepare_failed");
      }
      if (controller.signal.aborted) throw new CloudError("aborted");
      const result = await requestSubjectCutout({
        client,
        photo: photo.base64,
        signal: controller.signal,
        onPhase: (p) => dispatch({ type: "phase", phase: p.phase }),
      });
      // Belt and braces: the abort above already covers a changed photo.
      if (sourceRef.current === source) {
        addLayerRef.current(result.raster, { kind: "cloud", jobId: result.jobId });
      }
      dispatch({ type: "finished" });
    } catch (error) {
      dispatch({
        type: "failed",
        error: error instanceof CloudError ? error : new CloudError("unexpected_response"),
      });
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }, [client]);

  const value = useMemo<CloudCutout>(
    () => ({
      availability,
      cutout,
      consented,
      dialog,
      selectSubject: () => {
        if (consent.has()) void run();
        else setDialog("ask");
      },
      cancel: () => {
        dispatch({ type: "cancelling" });
        controllerRef.current?.abort();
      },
      dismissError: () => dispatch({ type: "dismiss" }),
      openAbout: () => setDialog("review"),
      closeDialog: () => setDialog(null),
      agree: () => {
        consent.give();
        setConsented(true);
        setDialog(null);
        void run();
      },
      withdraw: () => {
        consent.withdraw();
        setConsented(false);
        setDialog(null);
      },
    }),
    [availability, cutout, consented, dialog, consent, run],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCloudCutout(): CloudCutout {
  const value = useContext(Ctx);
  if (!value) throw new Error("useCloudCutout must be used inside CloudCutoutProvider");
  return value;
}
