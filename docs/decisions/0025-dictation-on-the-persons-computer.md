# 0025: Dictation runs on the person's own computer

Date: 2026-12-30. Status: accepted (Wasim asked for it on 2026-12-30, tracking issue #555, Lane 4). Adds one dependency (`onnxruntime-web@1.31.1`), a deploy step and two response headers. This record covers serving the model; the mic in the composer comes in its own PR.

## Context

People should be able to speak a question. Company questions are private, so where the recording goes matters as much as how well it's read.

## Decision

- **The recording never leaves the computer.** The speech model runs in the browser. The server sends the model's files and never gets sound. The words arrive only when the person sends the question.
- **The model is Cohere Transcribe 2 Nano** (Apache 2.0): 14 languages, a 4-bit encoder and an 8-bit decoder as ONNX files, 284 MB downloaded once. Files are pinned by revision, length and SHA-256 in `src/lib/dictation/model.ts`.
- **It runs on ONNX Runtime Web's CPU WebAssembly build.** The WebGPU build was no faster with these files, and its binary is over the 25 MiB a static asset may be. The build copies the CPU pair from the installed package to `/dictation/<version>/`, and `scripts/check-asset-size.mjs` fails a build with any larger asset.
- **We serve the model ourselves,** from the documents bucket under `dictation-model/<version>/`, to signed-in people only. The publisher never learns who uses it, and a file they change or remove changes nothing here. The model's licence and notice come through the same route, so whoever gets the model can read them (Apache 2.0, section 4).
- **The app's pages are isolated** with `Document-Isolation-Policy: isolate-and-credentialless`, which gives the model four threads. It covers one page, so frames and links to other sites keep working. Chrome and Edge have it. Elsewhere the model runs on one thread. Sign-in, invites, `/oauth`, `/open` and the API never get it.
- **Not on the public demo.** 284 MB is too much to ask of a stranger. Brain answers 404 there and the copy step doesn't run.

## Why this model

Measured on 2026-12-29 for another app of ours, on one Apple M4 with 16 GB, in Chrome:

| | This model, in the browser | Whisper on a server |
|---|---|---|
| Word errors, 120 clips of real speech | 8.3% | 10.3% |
| Names and numbers right, 110 in 100 clips of a voice model | 105 | 100 |

The first row ran the encoder on WebGPU; the texts were identical to WebAssembly's on all 105 clips both read. On four threads a 3-second phrase takes 0.33 s and a minute 4.45 s. On one thread the minute takes 13.7 s.

## Not measured

- **Our own questions:** section numbers, error codes, document titles. The numbers above come from another app's phrases. The combined eval after loop 4 covers ours.
- A mid-range laptop, Edge, Firefox and Safari, and a real microphone in a real room.

## What follows

- **The files are answered from `src/proxy.ts`, not a route handler.** OpenNext writes a route handler's body with no backpressure ([opennextjs-cloudflare#1483](https://github.com/opennextjs/opennextjs-cloudflare/issues/1483)), so a slow browser would fill the web Worker's 128 MB with a 206 MB file. Move it to a route handler only once that's fixed.
- **No limit on how often one person downloads it.** R2 charges nothing for data going out, the route needs a session, and there's no per-person limit to reuse.
- **The deploy knows what's stored by length and by its own manifest,** never by R2's ETag: Cloudflare doesn't promise what that is for this endpoint. The browser checks every file's SHA-256 itself.
- **A new model, or a changed file, is a new version.** The old folder stays until someone removes it ([operations runbook](../runbooks/operations.md), "Dictation's speech model").
