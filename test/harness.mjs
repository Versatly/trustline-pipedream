import app from "../components/trustline/trustline.app.mjs";

export function makeApp({
  apiKey, baseUrl = "https://trustline.app",
}) {
  const inst = {
    $auth: {
      api_key: apiKey,
    },
  };
  for (const [
    k,
    fn,
  ] of Object.entries(app.methods)) inst[k] = fn.bind(inst);
  inst._baseUrl = () => `${baseUrl.replace(/\/$/, "")}/api/v1`;
  return inst;
}

export function makeStep() {
  const exports = {};
  return {
    exports,
    export(k, v) {
      exports[k] = v;
    },
  };
}

export async function runAction(component, trustline, props) {
  const $ = makeStep();
  const ctx = {
    trustline,
    ...props,
  };
  const result = await component.run.call(ctx, {
    $,
  });
  return {
    result,
    summary: $.exports.$summary,
  };
}

export function makeSource(component, trustline, endpoint) {
  const store = new Map();
  const emitted = [];
  const responses = [];
  const ctx = {
    trustline,
    db: {
      get: (k) => store.get(k),
      set: (k, v) => store.set(k, v),
    },
    http: {
      endpoint,
      respond: (r) => responses.push(r),
    },
    $emit: (event, meta) => emitted.push({
      event,
      meta,
    }),
  };
  for (const [
    k,
    fn,
  ] of Object.entries(component.methods ?? {})) ctx[k] = fn.bind(ctx);
  return {
    ctx,
    store,
    emitted,
    responses,
    deploy: () => component.hooks.deploy.call(ctx),
    activate: () => component.hooks.activate.call(ctx),
    deactivate: () => component.hooks.deactivate.call(ctx),
    run: (event) => component.run.call(ctx, event),
  };
}
