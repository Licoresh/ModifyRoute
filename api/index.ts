import { createModifyRouteApp } from "../backend/dist/app.js";

let appPromise: ReturnType<typeof createModifyRouteApp> | null = null;

function getRuntime() {
  if (!appPromise) {
    appPromise = createModifyRouteApp();
  }
  return appPromise;
}

async function handleRequest(request: Request): Promise<Response> {
  const { app } = await getRuntime();
  return app.fetch(request);
}

export const GET = handleRequest;
export const POST = handleRequest;
export const PUT = handleRequest;
export const PATCH = handleRequest;
export const DELETE = handleRequest;
export const OPTIONS = handleRequest;
