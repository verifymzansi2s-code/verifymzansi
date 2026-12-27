// Stand-in for browser-only media and camera libraries in the Cloudflare
// Worker server bundle (next.config.js). Those packages are only lazily
// imported inside client handlers or effects and cannot run on the server;
// leaving them out of the server bundle keeps the main Worker well under
// Cloudflare's compressed upload limit without changing browser bundles.

function browserOnly(): never {
  throw new Error("Browser-only media library cannot run in the server Worker");
}

export default browserOnly;
export const ALL_FORMATS: never[] = [];
export const BlobSource = browserOnly;
export const BufferTarget = browserOnly;
export const Conversion = { init: browserOnly };
export const Input = browserOnly;
export const Mp4OutputFormat = browserOnly;
export const Output = browserOnly;
export const Quality = browserOnly;
export const FilesetResolver = { forVisionTasks: browserOnly };
export const FaceLandmarker = { createFromOptions: browserOnly };
export const FFmpeg = browserOnly;
export const FFFSType = {} as const;
export const fetchFile = browserOnly;
