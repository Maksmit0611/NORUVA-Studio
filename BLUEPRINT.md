# Reverse-engineering report + build meta-prompt
Target: `https://alexya.ai/studio` · Analysed 2026-12-07 with the REA MCP server (CDP bundle analysis) + page capture.
Clone: **Noura Studio** — own brand, zero Alexya branding, zero cost.

---

## 1. What REA actually observed

| Probe | Finding |
|---|---|
| `GET /studio` | 200 but server-redirects to `/auth?next=%2Fstudio`. The Studio is fully auth-gated; no Studio chunk is served to an anonymous client. |
| `rea.analyze_web_bundle` on `https://alexya.ai/` | 49 scripts parsed, 435,746 AST nodes, `parse_failures: 0`, completeness `complete`. |
| Vendor fingerprints | **Next.js** (confidence high, `next-runtime` detector, 10 chunks) + **React** (medium, `react-runtime`). App Router + **Turbopack** (`/_next/static/chunks/turbopack-aed94df781ff93d8.js`); content-hashed chunk names, no `buildId`, no `_buildManifest.js`. |
| Route candidates in bundle | `/`, `/_next/image` only — route table is server-held. |
| Endpoint candidates in bundle | `/api/auth/check-email`, `/api/mailerlite/add-user`, `/api/support`, `/api/user/perks`, `/api/welcome-promo-eligible` |
| Third parties | **PostHog** (endpoint candidate `$enabled_feature_flags` via `e.kv.get`), **MailerLite** (email capture) |
| Auth | Email magic-link + Google OAuth. Separate OAuth-protected MCP server at `https://mcp.alexya.ai/mcp`; per-assistant keys revocable at `/dashboard/api-keys`. |
| CDN | `cdn.alexya.ai`, all imagery `.webp`, width-suffixed variants (`-300-v1`, `-400-v1`, `-900-v1`) |
| Media pipeline | `/_next/image` — Next.js image optimiser |

**Honest limit:** the Studio's own React tree, its internal API routes and its model providers were never served to an unauthenticated client, so they are *not* observed. Everything in §2 below is reconstructed from the marketing site and the Academy guides (which document the Studio UI), not from Studio code. No account was created.

## 2. Reconstructed product model

Named engines (from pricing + Academy):

- **Cast / Create** — one avatar, locked identity. "Pick a style, shape her in 3D, give her a name." Same face in every later generation. Unlimited avatars, switchable in Studio / Infinite / Claude.
- **Limitless Images** / **High Quality Images** — two image tiers. Plan perk: N "unlimited days".
- **Nova** — prompt → whole video. Tag an avatar with `@name` inside the prompt: *"The girl is exactly @Sara. Seen from behind, she walks into a casino room, then turns and looks at the camera."*
- **Replace** — insert your avatar into a video you upload.
- **Omni Video** — premium video tier, N free gens per plan.
- **Infinite** — catalogue of already-viral trends; batch-remake each with your avatar, same shot / timing / punchline.
- **Multiply** — 1 finished video → 1–12 variants, each with a *different first-second hook* (text), selectable hook language, 40 credits each, auto-refund on failure, badge `×3` on the source item, "Download all", "Multiply again" never repeats a hook.
- **Variants (outfits)** — one clip → 4 versions, same face and motion, new outfit each (Blue/Yellow/Red/Brown).
- **MCP** — the whole Studio as tools in Claude/ChatGPT. Plan perks do NOT apply there; credits only.

Studio shell: avatar switcher · prompt box · preset chips · credit cost printed on the Generate button · history grid with hover actions (desktop) / corner button (mobile) · viewer with Download all.

Economics: credits, `$1 ≈ 211–295 credits`. Starter $9 (1,900cr ≈ 76 img / 11 vid) · Pro $29 (7,400cr) · Power $99 (29,200cr). Image ≈ 25cr, video ≈ 170cr.

## 3. The free-stack substitution

| Alexya | Noura (free) | Trade-off |
|---|---|---|
| Hosted diffusion models, credits | **Pollinations.ai** `image.pollinations.ai/prompt/…?model=flux` — keyless, free, unmetered | public queue → slower, occasional retries |
| LoRA / character lock for face consistency | **frozen seed + frozen appearance descriptor** per avatar, re-injected into every prompt | ~80–90% face match, not 100% |
| Nova / Omni video diffusion | **in-browser motion render**: Ken-Burns + parallax + grain over a generated still → canvas → `MediaRecorder` → WebM | real motion, not new content. Labelled as such. |
| Replace | not rebuilt | needs video diffusion; no free equivalent |
| Multiply | rebuilt fully — client-side hook overlay, N unique hooks, burn into image or clip | identical behaviour |
| Infinite trend catalogue | rebuilt as a local trend/preset library | trends are hand-seeded, not scraped |
| Postgres + S3 + auth | **IndexedDB + localStorage**, no account | single-device library |
| Next.js + Turbopack | **one `index.html`, vanilla JS, zero deps, zero build** | no SSR, no SEO — irrelevant for a private studio |
| Vercel | **Claude artifact / Cloudflare Pages free tier** | none |

Guardrails baked in: prompt sanitiser rejects named real people and any minor-coded term; all avatars explicitly adult and synthetic; no Alexya name, logo, copy or asset is reused.

---

## 4. THE META-PROMPT (optimised, self-contained)

> Paste this into any capable coding agent to regenerate Noura Studio from nothing.

```
ROLE
You are a senior front-end engineer who ships the smallest thing that fully works.
No framework, no build step, no dependency, no backend, no API key. One file.

GOAL
Build `index.html` — "Noura Studio", a private AI-influencer studio that runs from
file:// or any static host and costs the operator exactly $0 forever.

HARD CONSTRAINTS
1. Single HTML file. Vanilla JS + CSS. No npm, no CDN framework, no bundler.
2. Every network call must be keyless and free. Images: GET
   https://image.pollinations.ai/prompt/{urlencoded}?width=W&height=H&seed=S&model=flux&nologo=true
   Nothing else may be fetched. No telemetry, no analytics, no fonts from a CDN.
3. Persistence is IndexedDB (blobs) + localStorage (metadata). No server, no login.
4. Must work offline for everything except generation itself.
5. Never reproduce any third-party brand, logo, copy or asset.

IDENTITY LOCK — the core mechanic
An avatar is `{id, name, handle, seed:int, look:string, meta:{age,origin,hair,eyes,build,vibe}}`.
`look` is a frozen comma-separated physical descriptor written once at creation.
EVERY later generation composes exactly:
  `${look}, ${userScene}, ${tierSuffix}` with `seed` pinned to the avatar's seed
  (+ a per-shot offset for variety when the user asks for multiple shots).
Changing `look` or `seed` after creation is forbidden in the UI — that is what keeps
one face across a whole feed. Surface this to the user as "identity locked".

SCREENS (tab bar, no router)
· Cast     — grid of avatars; "New avatar" wizard: name, 6 archetype presets, pickers
             for age 18–40 / origin / hair / eyes / build / vibe; live 4-up preview;
             "Lock her in" persists her and jumps to Studio.
· Studio   — avatar switcher, prompt textarea, 12 scene preset chips (mirror selfie,
             coffee run, gym mirror, golden hour rooftop, airport fit check, car selfie,
             beach sunset, bedroom morning, city night, restaurant, hotel balcony, gym set),
             aspect 4:5 / 1:1 / 9:16, tier Fast | High Quality | Limitless, count 1/2/4,
             Generate. Every result lands in the library and the feed.
· Feed     — Instagram-style profile for the selected avatar: avatar photo, handle,
             counts, 3-col grid of her generations; tap a post to see the exact prompt.
· Motion   — pick a library still, choose a move (slow push-in, pull-back, pan L→R,
             handheld sway, reaction zoom), duration 3–10s; render with canvas +
             MediaRecorder to WebM and offer download. Label it honestly:
             "camera motion on a still — not a video model".
· Multiply — pick a still or clip, choose 1–12 variants, pick hook language;
             overlay a DIFFERENT viral hook per variant, drawn from a local hook bank,
             never repeating a hook already used on that item; export each.
· Library  — everything, newest first, filter by avatar, download one or all, delete.

HOOK BANK
≥24 hooks across styles (POV, question, number, confession, contrarian, calendar).
Picking N must return N distinct hooks and must exclude hooks already stored on the
source item. If N exceeds the remaining pool, say so instead of repeating.

SAFETY (non-negotiable, implement as code not comments)
`sanitize(prompt)` rejects and explains when the prompt contains a real person's name
pattern or any minor-coded term (kid, child, teen, schoolgirl, 17, …). All avatars are
adult and synthetic; the age picker starts at 18. Nothing explicit.

CREDITS
Show a credit meter that always reads "∞ free" — it exists to make the point that the
paid-tier mechanic was deliberately removed, not forgotten.

DESIGN
Dark editorial. Near-black #0a0a0b, warm off-white text, one accent (soft rose #e8a0a8).
System font stack. 12px radii, 1px hairline borders, no gradients-as-decoration, no emoji.
Generation tiles show a shimmer skeleton, then fade in. Fully responsive; usable one-handed
on a phone.

ROBUSTNESS
Pollinations is a public free queue: every image load gets a 45s timeout, 2 retries with
jittered backoff, and a per-tile Retry button on failure. Never let one failed tile break
a batch.

SELF-CHECK
Support `?selftest=1`: run console assertions over prompt composition (look+seed always
present), the sanitiser (blocks what it must, passes a normal prompt), and hook selection
(N distinct, no repeats, honest shortfall). Print PASS/FAIL per assertion.

DELIVER
The finished `index.html` plus a 10-line README stating what is free, what is
approximated, and the single known limitation of seed-based identity lock.
```

---

## 5. META-PROMPT v2 — the repair prompt (2026-12-07)

Written before any code changed, from two reproduced findings. §4 above says how to
build the app; this says how to fix it.

### 5.1 What was reported

> "Studio, feed, motion, multiply, library is not working and it is giving me the
> outcome that is made ai not looking real the avatar."

Two separate defects. Neither is where the report points.

### 5.2 Finding A — the five tabs were never broken

Reproduced live. With one avatar seeded, every view renders:

```
{feed:"ok: Feed", library:"ok: Library", motion:"ok: Motion",
 multiply:"ok: Multiply", studio:"ok: Studio"}
```

The defect is one line in `render()`:

```js
if(!S.avatars.length && S.tab!=="cast"){ S.tab="cast"; renderTabs(); }
```

With zero avatars, clicking Studio/Feed/Motion/Multiply/Library silently redirects
to Cast. No message, no reason — the tab looks dead. Smit's localStorage was empty,
so all five were unreachable and the app never said why.

**Required change.** Delete the redirect. Each of the five views renders its own
empty state: what the tab does, and one button that opens the Cast wizard. A tab
must never swallow a click.

### 5.3 Finding B — the realism ceiling is the model, not the prompt

Verified against the service, not guessed:

| request | keyless result |
| --- | --- |
| `GET image.pollinations.ai/models` | `["sana"]` |
| `GET gen.pollinations.ai/image/...?model=black-forest-labs/flux.1-schnell` | `401 — A valid API key is required` |
| `GET gen.pollinations.ai/image/...?model=tongyi-mai/z-image-turbo` | `401` |

The app sends `model=flux`. That parameter is **silently ignored** — every image to
date came from Sana, a small fast model whose faces read as AI. EXIF on a generated
file confirms `manufacturer=sana`.

Two levers, not equal:

- **Lever 1 — prompt craft on Sana.** Free, no account, available now. Worth real
  points, not a transformation.
- **Lever 2 — a free Pollinations key** (`enter.pollinations.ai/keys`, no card).
  Unlocks flux.1-schnell, z-image-turbo, nano-banana, seedream. This is the step
  change. `API_KEY` plumbing and the Speed button already exist.

**Required change.** Do both. Lever 1 is the default and as good as Sana gets.
Lever 2 is a visible one-paste upgrade that routes to `gen.pollinations.ai` with a
photoreal model and a model picker. Never claim Lever 1 reaches Lever 2's quality.

### 5.4 Prompt rewrite spec (Sana)

What the current prompt does wrong — it stacks realism clichés:

```
photorealistic, 85mm lens, shallow depth of field, natural skin texture,
soft natural light, highly detailed ... photorealistic, real human proportions,
no text, no watermark, no logo
```

1. `photorealistic` / `highly detailed` / `ultra detailed` are the exact tokens that
   pull a small model toward glossy 3D-render faces. They ask for *more polish*, and
   polish is what makes a face read as AI.
2. Lens jargon (`85mm f1.4`, `cinematic`) describes advertising photography.
   Advertising photography does not look like a real girl's camera roll.
3. `no text, no watermark, no logo` is appended as positive text. The URL carries no
   negative-prompt field, so those words are **in** the prompt. Naming a thing
   summons it.

Rules for the replacement:

- **One concrete capture device, plainly named.** "photo taken on an iPhone front
  camera", "35mm film snapshot" — not a focal length and an aperture.
- **Real-photo artefacts.** direct flash, slight overexposure, mild motion blur,
  compression grain, imperfect framing, a cut-off elbow.
- **Specific imperfect skin.** visible pores, faint under-eye shadows, uneven skin
  tone, forehead shine, a blemish or two. Not "natural skin texture".
- **Delete every quality token.** No photorealistic, highly/ultra detailed, 8k,
  masterpiece, beautiful, flawless, perfect, stunning, model.
- **Drop the fake negative string.** Nothing the URL cannot enforce.
- **Mid-twenties default.** `LOOKS.age` defaults to `"18"`; Sana renders 18 as a
  smooth doll face, which is the exact complaint. Default mid-twenties. Keep 18
  selectable — every avatar is and stays an adult.

Tiers become three photographic registers, not three quality levels: snapshot
(flash, phone, messy), daylight (window light, honest), film (35mm grain).

### 5.5 Invariants — do not break while fixing

- Identity lock stays: frozen `seed` + frozen descriptor per avatar.
  `composePrompt` keeps reading `av.look` and never re-derives it.
- `BANNED` minor-safety regexes and the `REAL_PERSON` block stay as code.
- The serial queue honouring 1 image / 45 s per IP stays, with retries **inside**
  one queue slot (that deadlock was already fixed once).
- Zero cost, no account, no server, single file, no build.
- `?selftest=1` still passes, extended to cover the new prompt rules and empty states.

### 5.6 On the tools the request named

Honest accounting, because theatre costs time and buys nothing:

- **image-prompt skill** — used. Source of §5.4's "drop quality-token spam, describe
  the scene specifically" rule.
- **ecc / gstack** — build, review and ship workflows. They do not touch what a
  diffusion model renders. Not used for the realism fix.
- **graphify** — knowledge graphs. No bearing on face realism.
- **ffmpeg** — a local CLI; it cannot run in the browser. Using it would mean
  shipping ffmpeg.wasm (~25 MB) to replace a MediaRecorder WebM that already works.
  Not worth it for a complaint about stills.

### 5.7 Done means

1. All five tabs reachable with zero avatars, each explaining itself.
2. Prompt composition carries no quality tokens and no fake negatives.
3. Age defaults mid-twenties.
4. A key routes to `gen.pollinations.ai` with a photoreal model + picker.
5. Two images generated and looked at, old prompt vs new, before claiming a win.
6. Selftests green, `public/index.html` refreshed, deployed.

---

## 6. Reference-image identity lock (2026-12-09)

Built on Smit's go-ahead. §5 fixed what a shot looks like; this fixes whether it is the same
person twice, which is the part that actually matters for an influencer.

### 6.1 Contract, read before building

From `gen.pollinations.ai/models` and `/docs` on 2026-12-09:

- Only models listing `image` under `input_modalities` accept a reference.
  **`tongyi-mai/z-image-turbo` and `black-forest-labs/flux.1-schnell` are text-only** — the two
  cheapest, and the two §5.3 recommended. They can never hold a face.
- Source images reach an image model as an `image_url` part on `POST /v1/chat/completions`,
  "as URLs or data URIs ... exactly as `/v1/images/edits` does". That route replies with a
  markdown embed followed by the plain public file URL.
- `media.pollinations.ai/upload` exists but needs a **secret `sk_` key**. Data URIs avoid it
  entirely — no upload, no extra round trip, nothing stored off the machine.

### 6.2 Design

- `av.ref` is a 512px JPEG data URI (~8 KB from a 32 KB source, measured). Lives in
  localStorage with the rest of the avatar.
- `lockFaceDialog()` locks a face from any shot already made of her, or from a file on disk.
- `loadTile(el, req)` now takes either a URL string (unchanged path) or `{prompt, ref}`, which
  routes to `fetchWithRef()`. One branch, no duplicated queue logic.
- The public URL the model returns is written back to `it.url`, so a reload still finds the
  image without regenerating it.
- Cast and avatar-bar thumbnails render `av.ref` directly: free, instant, and no drift, instead
  of regenerating a portrait on every page view.
- A lock only engages when `av.ref && API_KEY && modelTakesRef()`. Otherwise the old seed path
  runs, so nothing breaks keyless.

### 6.3 Verified, and not

Verified live on the deployed build: capture (32 KB source to 8 KB ref), the JPEG data-URI
shape, persistence across reload, the Cast badge and Lock/Replace/Clear buttons, the dialog's
empty state, thumbnails served from the stored face with no network call, and the routing
decision in all three states (no key / ref model / text-only model). 38/38 selftests pass.

**Not verified:** the `POST /v1/chat/completions` call itself. A probe with a fake key returns
`401`, and auth is checked before the body, so the request shape is unproven. It stays unproven
until Smit pastes a real key.
