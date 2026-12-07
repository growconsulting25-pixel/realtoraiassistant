/**
 * Embed: <script src="https://<app>/widget.js" data-assistant="ra_xxx" async></script>
 * Optional: data-target="#element-id" renders inline instead of the floating launcher.
 * The loader only draws the launcher and an iframe. All conversation logic and data stay inside the iframe
 * (served from our origin, embeddable only on the realtor's verified domains via CSP frame-ancestors).
 */
(() => {
  const script = document.currentScript as HTMLScriptElement | null;
  if (!script) return;
  const publicId = script.dataset.assistant ?? "";
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(publicId)) return;
  const w = window as unknown as Record<string, unknown>;
  const key = "__utilmoRealtor_" + publicId;
  if (w[key]) return; // loaded twice
  w[key] = true;
  const base = new URL(script.src).origin;
  const SRC = "utilmo-ra";

  type Theme = { assistantName: string; primaryColor: string; accentColor: string; avatarUrl: string; launcherLabelFr: string; launcherLabelEn: string; position: "right" | "left"; radius: number };
  const hex = (s: string, d: string) => (/^#[0-9a-fA-F]{6}$/.test(s) ? s : d);
  const lang = () => (document.documentElement.lang || navigator.language || "fr").toLowerCase().startsWith("en") ? "en" : "fr";

  fetch(`${base}/api/widget/${publicId}/bootstrap`).then((r) => (r.ok ? r.json() : null)).then((b: { available: boolean; theme: Theme } | null) => {
    if (!b || !b.available) return;
    const t = b.theme;
    const target = script.dataset.target ? document.querySelector(script.dataset.target) : null;
    let iframe: HTMLIFrameElement | null = null, open = false;

    const makeFrame = (inline: boolean) => {
      const f = document.createElement("iframe");
      f.src = `${base}/w/${publicId}`;
      f.title = t.assistantName || "Assistant";
      f.setAttribute("allow", "clipboard-write");
      f.style.cssText = inline ? "width:100%;height:100%;min-height:560px;border:0;border-radius:" + t.radius + "px;" : "border:0;width:100%;height:100%;border-radius:" + t.radius + "px;background:#fff;";
      return f;
    };

    window.addEventListener("message", (e) => {
      if (e.origin !== base || !iframe || e.source !== iframe.contentWindow) return;
      const d = e.data as { source?: string; type?: string };
      if (!d || d.source !== SRC) return;
      if (d.type === "ready") iframe.contentWindow!.postMessage({ source: SRC, type: "init", path: location.pathname, language: lang() }, base);
      if (d.type === "close") setOpen(false);
    });

    if (target) { iframe = makeFrame(true); target.appendChild(iframe); return; }

    const host = document.createElement("div");
    host.style.cssText = "position:fixed;bottom:20px;z-index:2147483000;" + (t.position === "left" ? "left:20px;" : "right:20px;");
    const root = host.attachShadow({ mode: "closed" });
    const primary = hex(t.primaryColor, "#4c2b7b");
    root.innerHTML = `<style>
      :host{all:initial}
      .p{position:absolute;bottom:76px;${t.position === "left" ? "left" : "right"}:0;width:392px;height:min(640px,calc(100vh - 120px));box-shadow:0 18px 50px -12px rgba(0,0,0,.28),0 4px 14px rgba(0,0,0,.08);border-radius:${t.radius}px;display:none;background:#fff}
      .p.o{display:block}
      button{all:unset;cursor:pointer;height:60px;min-width:60px;border-radius:999px;background:${primary};color:#fff;display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:0 20px;box-sizing:border-box;font:600 15px Montserrat,system-ui,sans-serif;box-shadow:0 18px 50px -12px rgba(0,0,0,.28)}
      button:focus-visible{outline:3px solid ${hex(t.accentColor, "#f47421")};outline-offset:3px}
      img{width:36px;height:36px;border-radius:50%;background:#fff;object-fit:contain}
      @media (max-width:520px){.p{position:fixed;inset:0;width:100vw;height:100dvh;border-radius:0;bottom:0}.p.o~button{display:none}}
    </style><div class="p" role="dialog" aria-label=""></div><button type="button" aria-expanded="false"></button>`;
    const panel = root.querySelector(".p") as HTMLDivElement, btn = root.querySelector("button") as HTMLButtonElement;
    panel.setAttribute("aria-label", t.assistantName || "Assistant");
    const label = lang() === "en" ? t.launcherLabelEn : t.launcherLabelFr;
    if (t.avatarUrl) { const img = document.createElement("img"); img.alt = ""; img.src = new URL(t.avatarUrl, base).toString(); btn.appendChild(img); }
    const span = document.createElement("span"); span.textContent = label || "Chat"; btn.appendChild(span);

    function setOpen(v: boolean) {
      open = v;
      if (open && !iframe) { iframe = makeFrame(false); panel.appendChild(iframe); } // created lazily: no session until the visitor opens
      if (open) setTimeout(() => iframe?.focus(), 60); // move keyboard / screen-reader focus into the dialog
      panel.classList.toggle("o", open);
      btn.setAttribute("aria-expanded", String(open));
      span.textContent = open ? "×" : label || "Chat";
      if (!open) btn.focus();
    }
    btn.addEventListener("click", () => setOpen(!open));
    document.addEventListener("keydown", (e) => { if (open && e.key === "Escape") setOpen(false); });
    document.body.appendChild(host);
  }).catch(() => { /* never break the host page */ });
})();
