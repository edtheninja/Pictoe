# Local AI with Ollama

Pictoe can ask **your own Ollama** to turn a free-form request ("make it feel like a rainy
evening") into slider changes. It is the same contract as the rest of the Intent Bar: the AI
**suggests**, you **preview** it, and nothing changes until you press **Apply**.

It is off until you turn it on, and it runs on your machine. No account, no key, no cost.

## What is sent, and what is not

| Sent to your Ollama                                                                                                                                       | Never sent                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| The words you typed                                                                                                                                       | The photo, in any size or form                       |
| A few numbers about the photo's tones: average brightness, how much is crushed to black or blown to white, tonal range, and whether it leans warm or cool | Your file name, your other photos, your edit history |

The address is the one you set (by default `http://localhost:11434`). Pictoe contacts it only
after you turn Local AI on, and only when you press **Ask AI** or **Check connection**.

## Set it up

1. Install Ollama (https://ollama.com) and get a model that follows instructions well, for
   example: `ollama pull llama3.2:3b` (small and quick) or `ollama pull qwen2.5:7b`.
2. Let Pictoe's page talk to Ollama. Browsers block a web page from calling another address
   unless that address allows it, so start Ollama with the page's address allowed:

   ```bash
   # for a local dev copy of Pictoe
   OLLAMA_ORIGINS="http://localhost:8080" ollama serve
   ```

   Use your own Pictoe address if it differs (the installed app, or your deployed site). On a Mac
   running the Ollama app, set it with `launchctl setenv OLLAMA_ORIGINS "http://localhost:8080"`
   and restart Ollama.

3. In Pictoe open the **Intent** tool, press **Local AI (Ollama)**, tick **Ask a local AI**, and
   choose a model from the list. If the list does not appear, the message under the address says
   why (usually Ollama is not running, or step 2 was missed).
4. Describe the change and press **Ask AI**. Up to three suggestions appear, each marked with the
   model that gave it. Tap one to preview it, then **Apply** or **Dismiss**. **Cancel** stops a
   slow answer.

## What it can and cannot do

- It can propose changes to the light, colour and detail sliders (exposure, contrast, highlights,
  shadows, saturation, temperature, clarity and so on).
- It does **not** cut out subjects, remove objects or replace skies. Those need a segmentation or
  generative model, which a text model cannot provide; they stay behind Pictoe's cloud engine.
- Small models can misunderstand. That is why every value is checked first: only known sliders,
  only numbers, each limited to the slider's own range. A bad answer becomes at worst a
  suggestion you can dismiss.

## Where the settings live

On this device only (the browser's local storage, key `pictoe.ollama.v1`). Clearing site data
turns Local AI off again.

## For whoever deploys Pictoe

The page calls Ollama directly from the browser. If a Content-Security-Policy is ever added to the
deployed site, its `connect-src` must allow the Ollama address people use (by default
`http://localhost:11434`), or Ask AI will report that Ollama can't be reached. There is none today.
A page served over `https://` can still call `http://localhost` (browsers treat it as secure), but
not another machine's plain `http://` address.
