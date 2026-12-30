// Runs on the browser's audio thread: hands every slice of sound to the page, mixed to one channel. Kept as source text
// and loaded from a Blob, because Turbopack has no way to build a worklet file. It also means a press fetches nothing.
const SOURCE = `
registerProcessor("useful-brain-capture", class extends AudioWorkletProcessor {
  process([channels]) {
    const first = channels && channels[0];
    if (first) {
      const mono = first.slice();
      for (const other of channels.slice(1)) for (let i = 0; i < mono.length; i++) mono[i] += other[i];
      if (channels.length > 1) for (let i = 0; i < mono.length; i++) mono[i] /= channels.length;
      this.port.postMessage(mono, [mono.buffer]);
    }
    return true;
  }
});`;

/** Adds the processor to a context, and answers the node that runs it. */
export async function captureNode(context: AudioContext): Promise<AudioWorkletNode> {
  const url = URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  return new AudioWorkletNode(context, "useful-brain-capture", { numberOfOutputs: 0 });
}
