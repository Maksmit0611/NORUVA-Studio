/**
 * Noura's image endpoint: several Workers AI models behind one route.
 *
 * The browser holds no credential, because there is none - the AI binding is
 * server-side. The Workers Free plan has no overage path, so this cannot bill:
 * past 10,000 neurons/day the binding throws and the tile says so.
 *
 * Every entry below was written from that model's published schema-input.json,
 * not guessed. `neurons` mirrors the published price so the UI can show what a
 * shot costs against the daily allowance.
 */
const tiles = (w, h) => Math.ceil(w / 512) * Math.ceil(h / 512);
const mp = (w, h) => (w * h) / (1024 * 1024);

const MODELS = {
  /* prompt + steps only: no seed, so this one cannot hold a face. */
  schnell: {
    id: "@cf/black-forest-labs/flux-1-schnell",
    label: "FLUX.1 Schnell", seed: false, ref: false,
    build: o => ({ prompt: o.prompt, steps: Math.min(o.steps || 4, 8) }),
    neurons: o => 4.8 * tiles(o.width, o.height) + 9.6 * Math.min(o.steps || 4, 8)
  },
  /* Leonardo, seeded: a frozen seed holds a face without a reference image. */
  lucid: {
    id: "@cf/leonardo/lucid-origin",
    label: "Leonardo Lucid Origin", seed: true, ref: false,
    build: o => ({ prompt: o.prompt, seed: o.seed, width: o.width, height: o.height,
                   guidance: o.guidance ?? 4.5, steps: Math.min(o.steps || 10, 40) }),
    neurons: o => 636 * tiles(o.width, o.height) + 12 * Math.min(o.steps || 10, 40)
  },
  /* Leonardo Phoenix: seeded AND the only one here with a negative prompt. */
  phoenix: {
    id: "@cf/leonardo/phoenix-1.0",
    label: "Leonardo Phoenix", seed: true, ref: false, negative: true,
    build: o => {
      const b = { prompt: o.prompt, seed: o.seed, width: o.width, height: o.height,
                  guidance: o.guidance ?? 2, num_steps: Math.min(o.steps || 25, 50) };
      if (o.negative_prompt) b.negative_prompt = o.negative_prompt;
      return b;
    },
    neurons: o => 530 * tiles(o.width, o.height) + 10 * Math.min(o.steps || 25, 50)
  },
  /* FLUX.2 Klein 4B. Takes multipart/form-data, NOT a JSON body - and `body`
     must be the SERIALISED stream, with the boundary carried in contentType.
     Four object-shaped bodies were tried and all answered "3030: prompt is
     required"; this shape is from Cloudflare's own binding example
     (changelog 2026-01-15). Up to four references as input_image_0..3, each
     under 512x512. steps is fixed at 4 on this distilled model.
     Cheapest path to a locked face: ~31 neurons a shot at 512px, ~318/day. */
  klein4b: {
    id: "@cf/black-forest-labs/flux-2-klein-4b",
    label: "FLUX.2 Klein 4B", seed: true, ref: true, form: true, maxRef: 4,
    /* Written from the documented binding example but NEVER RUN: the daily
       allowance was spent when it landed. Prove it before trusting it, and
       look at the pixels - flux-2-dev answered 200 with a canned sample. */
    unproven: true,
    fields: o => {
      const f = { prompt: o.prompt, width: String(o.width), height: String(o.height) };
      if (o.seed != null) f.seed = String(o.seed);
      return f;
    },
    neurons: o => 26.05 * tiles(o.width, o.height) + 5.37 * (o.ref ? 1 : 0)
  },
  /* Bigger sibling of klein4b: 9B params, same multipart request shape.
     Pricing read from developers.cloudflare.com/workers-ai/platform/pricing/
     on 2026-12-28: 1363.64 neurons/MP output, 181.82 neurons/MP input image.
     At 512x512 (0.25 MP) that is 340.91 + 45.46 per reference = ~386/shot,
     ~13x klein4b's price for presumably sharper detail. Also NEVER RUN. */
  klein9b: {
    id: "@cf/black-forest-labs/flux-2-klein-9b",
    label: "FLUX.2 Klein 9B", seed: true, ref: true, form: true, maxRef: 4,
    unproven: true,
    fields: o => {
      const f = { prompt: o.prompt, width: String(o.width), height: String(o.height) };
      if (o.seed != null) f.seed = String(o.seed);
      return f;
    },
    neurons: o => 340.91 * tiles(o.width, o.height) + 45.46 * (o.ref ? 1 : 0)
  }
};

/** A data URI from the browser, as the bytes the form field needs. */
function dataUriToBlob(u) {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(u || "");
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

const json = (o, status) =>
  new Response(JSON.stringify(o), {
    status, headers: { "content-type": "application/json", "cache-control": "no-store" }
  });
const err = (why, status) => json({ error: why }, status);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    /* The catalogue, so the picker is built from what the Worker really has. */
    if (url.pathname === "/api/models") {
      return json(Object.entries(MODELS).map(([k, m]) => ({
        key: k, label: m.label, seed: !!m.seed, ref: !!m.ref,
        negative: !!m.negative, unproven: !!m.unproven,
        neurons1024: Math.round(m.neurons({ width: 1024, height: 1024 }))
      })), 200);
    }
    if (url.pathname !== "/api/gen") return err("no such endpoint", 404);
    if (req.method !== "POST") return err("POST only", 405);

    let body;
    try { body = await req.json(); } catch (e) { return err("body is not JSON", 400); }

    const m = MODELS[body.model] || MODELS.schnell;
    const o = {
      prompt: String(body.prompt || "").trim().slice(0, 2048),
      negative_prompt: body.negative_prompt ? String(body.negative_prompt).slice(0, 512) : "",
      width: Math.min(Math.max(parseInt(body.width, 10) || 1024, 256), 2048),
      height: Math.min(Math.max(parseInt(body.height, 10) || 1024, 256), 2048),
      steps: parseInt(body.steps, 10) || 0,
      seed: body.seed == null ? null : (parseInt(body.seed, 10) || 0),
      ref: typeof body.ref === "string" && body.ref ? body.ref : null
    };
    if (!o.prompt) return err("prompt is empty", 400);
    if (o.ref && !m.ref) o.ref = null;

    /* Two call shapes. Most models take a plain JSON body. The FLUX.2 family
       takes multipart/form-data: FormData does not expose its serialised bytes
       or boundary, so it is run through a Response to get both.
       flux-2-dev stays out: it answers 200 with a canned "FLUX.2" sample that
       ignores the prompt, while billing 600 neurons. Never trust its status. */
    let input;
    if (m.form) {
      const form = new FormData();
      const f = m.fields(o);
      for (const k in f) form.append(k, f[k]);
      if (o.ref) {
        const b = dataUriToBlob(o.ref);
        if (b) form.append("input_image_0", b, "ref0.jpg");
      }
      const fr = new Response(form);
      input = { multipart: { body: fr.body, contentType: fr.headers.get("content-type") } };
    } else {
      input = m.build(o);
    }

    let out;
    try {
      out = await env.AI.run(m.id, input);
    } catch (e) {
      /* The binding's own words. 8007 is the content filter; the daily cap
         also arrives through here rather than as an HTTP 429. */
      return err(String((e && e.message) || e), 502);
    }
    /* Two output shapes in the wild: flux-1-schnell and lucid-origin answer
       { image: "<base64>" }, while others hand back the bytes as a stream. */
    const head = {
      "content-type": "image/jpeg", "cache-control": "no-store",
      "x-model": m.id, "x-neurons": String(Math.round(m.neurons(o)))
    };
    if (out && typeof out.image === "string") {
      const bin = atob(out.image);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new Response(bytes, { headers: head });
    }
    if (out instanceof ReadableStream) return new Response(out, { headers: head });
    if (out instanceof ArrayBuffer || ArrayBuffer.isView(out))
      return new Response(out, { headers: head });
    /* Name what did come back, so the shape is found by reading, not guessing. */
    return err("unexpected output: " + (out === null ? "null" : typeof out)
               + " keys=" + JSON.stringify(Object.keys(out || {})).slice(0, 200), 502);
  }
};
