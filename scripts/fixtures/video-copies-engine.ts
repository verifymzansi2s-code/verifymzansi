// The real video copies Worker for scripts/check-video-copies-runtime.mjs, with
// only the two things that computer lacks replaced: the website (APP) and
// Cloudflare's container are HTTP addresses there.
import worker, { VideoCopier } from "../../workers/video-copies";

type Env = { APP_ADDRESS: string; CONVERTER_ADDRESS: string } & Record<string, unknown>;

/** The website streams a video through its own code, so its length is not known here. */
function streamed(response: Response): Response {
  if (!response.body) return response;
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  });
  const headers = new Headers(response.headers);
  headers.delete("Content-Length");
  return new Response(body, { status: response.status, headers });
}

export class TestCopier extends VideoCopier {
  constructor(state: { storage: never }, env: Env) {
    super({
      storage: state.storage,
      container: {
        running: true,
        start() {},
        setInactivityTimeout: async () => {},
        getTcpPort: () => ({
          fetch: (input, init) => {
            const { pathname, search } = new URL(String(input));
            return fetch(`${env.CONVERTER_ADDRESS}${pathname}${search}`, init);
          },
        }),
      },
    });
  }
}

const engine = {
  scheduled(event: { cron: string; scheduledTime: number }, env: Env, ctx: unknown) {
    const APP = {
      async fetch(input: string, init: RequestInit = {}) {
        const { pathname, search } = new URL(input);
        const response = await fetch(`${env.APP_ADDRESS}${pathname}${search}`, init);
        return (init.method ?? "GET") === "GET" ? streamed(response) : response;
      },
    };
    return worker.scheduled!(event, { ...env, APP } as never, ctx as never);
  },
};

export default engine;
