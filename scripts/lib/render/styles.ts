// The styles of the page. The first ":root" block is the theme: scripts/gen-ask.mjs and a test of the GUI read its colors from this file.
export const CSS = `
:root{
  --bar-h:56px;
  --bg:#f6f7f9;--panel:#ffffff;--ink:#18202c;--muted:#5a6475;--line:#d8dce3;--edge:#535f70;--up:#1c6fd1;--down:#e0560b;--focus:#E8A33D;
  --c4-person:#0b3d78;--c4-system:#1168bd;--c4-container:#3f86d0;--c4-component:#8cc0f2;--c4-external:#8791a1;--c4-ink:#ffffff;--c4-component-ink:#0b2540;--boundary:#7d8799;
  --biz:#fff5a8;--biz-s:#a89a2c;--app:#b6eef6;--app-s:#338fa0;--tech:#cbe8b9;--tech-s:#558f42;--mot:#dcd6ff;--mot-s:#6f62c9;--str:#f6dcaa;--str-s:#ae8330;--impl:#ffdfe3;--impl-s:#b85f6c;--oth:#ffffff;--oth-s:#8f8f8f;
  --band-biz:#fffbe0;--band-app:#e9fafc;--band-tech:#eef8e8;--band-mot:#f1efff;--band-str:#fdf4e3;--band-impl:#fff1f3;--band-oth:#f7f7f7;
  --am-ink:#18202c;
  --g0:#6a4bd6;--g1:#c2417a;--g2:#0d8577;--g3:#a8571c;--g4:#6b7a1e;--g5:#3949ab;--g6:#8e3fa0;--g7:#b23b3b;--g-fill:.07;
  --sketch-ink:#0b3d78;--removed:#b3261e;--pending:#f2a900;
  color-scheme:light;
}
:root[data-theme="dark"]{
  --bg:#10141b;--panel:#18202a;--ink:#e8edf4;--muted:#98a3b4;--line:#2a3340;--edge:#a9b4c4;--up:#5aa7ff;--down:#ff8a4c;--focus:#E8A33D;
  --c4-person:#1d5aa3;--c4-system:#2a78c9;--c4-container:#4a93dc;--c4-component:#9ccaf5;--c4-external:#5d6778;--boundary:#8190a6;
  --biz:#5a5220;--biz-s:#d7c44e;--app:#17454e;--app-s:#56c3d6;--tech:#28481f;--tech-s:#86c96c;--mot:#353061;--mot-s:#a79cf0;--str:#5a4520;--str-s:#e0b25a;--impl:#5a2a31;--impl-s:#ee97a3;--oth:#232b36;--oth-s:#8f98a6;
  --band-biz:#1d1b10;--band-app:#101e22;--band-tech:#121c10;--band-mot:#18162a;--band-str:#1f1910;--band-impl:#221316;--band-oth:#161b22;
  --am-ink:#eef2f7;
  --g0:#a08cff;--g1:#f07aac;--g2:#4fd1c0;--g3:#f0a060;--g4:#c3d36a;--g5:#8ea2ff;--g6:#d58cf0;--g7:#ff8a8a;--g-fill:.11;
  --sketch-ink:#9cc8f5;--removed:#ff6b5e;--pending:#ffd24a;
  color-scheme:dark;
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 "Atkinson Hyperlegible Next",system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;overflow:hidden}
button,select{font:inherit;color:inherit}
.bar{position:fixed;inset:0 0 auto 0;height:var(--bar-h);display:flex;align-items:center;gap:16px;padding:0 16px;background:var(--panel);border-bottom:1px solid var(--line);z-index:20;transition:transform .25s ease}
.brand{display:flex;flex-direction:column;min-width:0;flex:0 1 auto}
.brand strong{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand span{font-size:12px;color:var(--muted)}
.views{display:flex;align-items:center;gap:6px;flex:1 1 auto;min-width:0}
.views select{flex:1 1 auto;min-width:0;width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg)}
.tools{display:flex;gap:6px;flex-wrap:nowrap;overflow-x:auto}
.bar button{padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);cursor:pointer;white-space:nowrap}
.bar button:hover{border-color:var(--muted)}
.bar button.on{background:var(--ink);color:var(--bg)}
.bar button.primary{background:var(--c4-system);border-color:var(--c4-system);color:#fff}
.stage{position:fixed;inset:var(--bar-h) 0 0 0;display:flex;align-items:center;justify-content:center}
.view{width:100%;height:100%;display:flex;align-items:center;justify-content:center;position:relative}
svg.diagram{display:block;width:100%;height:100%;cursor:grab;touch-action:none;user-select:none}
svg.diagram.panning{cursor:grabbing}
.bgrect{fill:transparent}
body.presenting .bar{transform:translateY(-100%)}
body.presenting.reveal-top .bar{transform:none}
body.presenting .stage{inset:0}
/* C4 */
.node .shape{stroke-width:2;transition:filter .2s,opacity .25s}
.k-person .shape{fill:var(--c4-person);stroke:color-mix(in srgb,var(--c4-person) 70%,#000)}
.k-system .shape{fill:var(--c4-system);stroke:color-mix(in srgb,var(--c4-system) 70%,#000)}
.k-container .shape{fill:var(--c4-container);stroke:color-mix(in srgb,var(--c4-container) 70%,#000)}
.k-component .shape{fill:var(--c4-component);stroke:color-mix(in srgb,var(--c4-component) 65%,#000)}
.k-external .shape{fill:var(--c4-external);stroke:color-mix(in srgb,var(--c4-external) 70%,#000)}
.node.c4 .rim{fill:none;stroke:rgba(255,255,255,.55);stroke-width:2}
.node.c4 text{fill:var(--c4-ink)}
.node.k-component text{fill:var(--c4-component-ink)}
.node.c4 .meta,.node.c4 .desc{opacity:.9}
.node.st-deprecated{opacity:.55}
.node.st-deprecated .shape{stroke-dasharray:3 4}
.node.st-planned .shape{stroke-dasharray:14 5;stroke-width:3}
.node.k-person{--sk:var(--c4-person)}.node.k-system{--sk:var(--c4-system)}.node.k-container{--sk:var(--c4-container)}.node.k-component{--sk:var(--c4-component)}.node.k-external{--sk:var(--c4-external)}
.node.l-biz{--sk:var(--biz-s)}.node.l-app{--sk:var(--app-s)}.node.l-tech{--sk:var(--tech-s)}.node.l-mot{--sk:var(--mot-s)}.node.l-str{--sk:var(--str-s)}.node.l-impl{--sk:var(--impl-s)}.node.l-oth{--sk:var(--oth-s)}
.node.sketchy .shape{fill-opacity:.05;stroke:none;stroke-dasharray:none}
.node.sketchy .rim{stroke:none}
.sk-fill,.sk-line,.sk-edge,.sk-strike,.ch-outline{fill:none;stroke-linecap:round;stroke-linejoin:round}
.node.sketchy .sk-fill{stroke:var(--sk,var(--sketch-ink));stroke-width:1;stroke-opacity:.55}
.node.sketchy .sk-line{stroke:var(--sketch-ink);stroke-width:1.8}
.node.sketchy.st-planned .sk-line{stroke-dasharray:14 7}
.node.c4.sketchy text,.node.am.sketchy text{fill:var(--sketch-ink)}
.node.sketchy text{paint-order:stroke;stroke:var(--bg);stroke-width:4px;stroke-linejoin:round}
.edge .line.sk-under{stroke-opacity:0}
.edge .sk-edge{stroke:var(--sketch-ink);stroke-width:2}
.dimming .node:not(.lit) .sk-fill,.dimming .node:not(.lit) .sk-line{opacity:.18}
.dimming .edge.lit .sk-edge{stroke:var(--down);stroke-width:3}
.sketch-sample .shape{fill:none;stroke:none}.sketch-sample .sk-fill{stroke:var(--c4-container);stroke-width:.8;stroke-opacity:.55}.sketch-sample .sk-line{stroke:var(--sketch-ink);stroke-width:1.4}
.node.ch-removed,.node.ch-retired,.edge.ch-removed{opacity:.5}
.node.where-frame{opacity:.55}
.edge.ch-changed .sk-edge{stroke-width:3}
.node .sk-strike{stroke:var(--removed);stroke-width:3}
.node .ch-outline{fill:none;stroke:var(--sketch-ink);stroke-width:2.2}
.mark circle{fill:var(--panel);stroke:var(--sketch-ink);stroke-width:1.8}
.mark text{fill:var(--sketch-ink)}
.mark.m-removed circle,.mark.m-retired circle{stroke:var(--removed)}
.mark.m-removed text,.mark.m-retired text{fill:var(--removed)}
.mark.m-pending circle{fill:var(--pending);stroke:var(--pending)}
.mark.m-pending text{fill:#1a1a1a}
.node .mark text,.node.c4 .mark text,.node.am .mark text{fill:var(--sketch-ink)}
.node .mark.m-removed text,.node .mark.m-retired text,.node.c4 .mark.m-removed text,.node.c4 .mark.m-retired text,.node.am .mark.m-removed text,.node.am .mark.m-retired text{fill:var(--removed)}
.node .mark.m-pending text,.node.c4 .mark.m-pending text,.node.am .mark.m-pending text{fill:#1a1a1a}
.preview-banner{position:fixed;inset:var(--bar-h) 0 auto 0;height:32px;display:flex;align-items:center;justify-content:center;padding:0 16px;background:var(--pending);color:#1a1a1a;font-weight:600;font-size:14px;z-index:19;text-align:center}
body.preview .stage{inset:calc(var(--bar-h) + 32px) 0 0 0}
body.presenting .preview-banner{top:0}
body.presenting.preview .stage{inset:32px 0 0 0}
body.preview .drawer{top:calc(var(--bar-h) + 44px)}
body.presenting.preview .drawer{top:44px}
.boundary rect{fill:none;stroke:var(--boundary);stroke-width:2.2;stroke-dasharray:12 7}
.boundary text{fill:var(--muted)}
.boundary .b-title{fill:var(--ink)}
/* ArchiMate */
.node.am .shape{stroke-width:1.8}
.node.am.parent .shape{fill-opacity:.55}
.node.am text{fill:var(--am-ink)}
.node.am .icon{color:var(--am-ink);opacity:.8}
.node.am .dist{fill:var(--muted)!important;font-weight:700}
.l-biz .shape{fill:var(--biz);stroke:var(--biz-s)}.l-app .shape{fill:var(--app);stroke:var(--app-s)}.l-tech .shape{fill:var(--tech);stroke:var(--tech-s)}
.l-mot .shape{fill:var(--mot);stroke:var(--mot-s)}.l-str .shape{fill:var(--str);stroke:var(--str-s)}.l-impl .shape{fill:var(--impl);stroke:var(--impl-s)}.l-oth .shape{fill:var(--oth);stroke:var(--oth-s);stroke-dasharray:6 4}
.band rect{stroke:var(--line);stroke-width:1}
.b-biz rect{fill:var(--band-biz)}.b-app rect{fill:var(--band-app)}.b-tech rect{fill:var(--band-tech)}.b-mot rect{fill:var(--band-mot)}.b-str rect{fill:var(--band-str)}.b-impl rect{fill:var(--band-impl)}.b-oth rect{fill:var(--band-oth)}
.band text{fill:var(--muted);letter-spacing:.12em}
/* edges */
.edge .line{fill:none;stroke:var(--edge);stroke-width:2.4;transition:opacity .25s,stroke .2s}
.edge.t-association .line{stroke-width:1.8}
.edge.derived .line{opacity:.75}
.edge .hit{fill:none;stroke:transparent;stroke-width:18;pointer-events:stroke}
.edge .flow{fill:none;stroke:var(--edge);stroke-width:7;stroke-linecap:round;stroke-dasharray:0 34;opacity:0;pointer-events:none}
body.flowing .edge .flow{opacity:.9;animation:march 1.1s linear infinite}
@keyframes march{to{stroke-dashoffset:-34}}
.elabel rect{fill:var(--bg);opacity:.92;stroke:var(--line)}
.elabel .etext{fill:var(--ink)}
.elabel.on-demand{display:none}
body.labels .elabel.on-demand,.edge.up .elabel.on-demand,.edge.down .elabel.on-demand{display:inline}
.edge.up .line,.edge.up .flow{stroke:var(--up);stroke-width:3.4}
.edge.down .line,.edge.down .flow{stroke:var(--down);stroke-width:3.4}
.edge.up .flow,.edge.down .flow{opacity:.9;animation:march 1.1s linear infinite}
/* dimming during trace/animation */
.dimming .node:not(.lit) .shape,.dimming .node:not(.lit) text,.dimming .node:not(.lit) .icon{opacity:.18}
.dimming .edge:not(.up):not(.down):not(.lit){opacity:.1}
.dimming .edge.lit .line{stroke:var(--down);stroke-width:3.4}
/* the lens: the chain past the neighbours at half strength, its text in full (">": the marks keep their own color) */
.dimming .node.far .shape,.dimming .node.far .icon,.dimming .node.far .rim,.dimming .node.far .sk-fill,.dimming .node.far .sk-line,.dimming .edge.far .line,.dimming .edge.far .sk-edge{opacity:.45}
.dimming .node.far>text{fill:var(--ink);opacity:1}
.dimming .edge.far .flow{opacity:.4}
/* the ring (client/ring.ts): 5 of line and 13 of halo outside the border, 2.5 on the anchor; a mask hides what is inside */
.ring{pointer-events:none}
.ring .ring-line,.ring .ring-halo{fill:none;stroke:var(--focus);stroke-width:12}
.ring .ring-halo{stroke-width:28;opacity:.28}
.ring.anchor .ring-line{stroke:var(--ink);stroke-width:7}
.node.sel .ring.anchor{display:none}
.ring.weak{opacity:.55}
.dimming .node:not(.lit) .ring{opacity:.18}
.dimming .node.far .ring{opacity:.45}
.node.pulse .shape{animation:pulse 1s ease-out}
@keyframes pulse{0%{filter:drop-shadow(0 0 0 var(--focus))}40%{filter:drop-shadow(0 0 14px var(--focus))}100%{filter:drop-shadow(0 0 0 transparent)}}
/* intro */
.intro .node{animation:pop .5s cubic-bezier(.2,.8,.2,1.2) both;animation-delay:calc(var(--i) * 45ms)}
.intro .edge{animation:fade .6s ease both;animation-delay:calc(var(--n) * 45ms + 150ms)}
.intro .band{animation:fade .5s ease both;animation-delay:calc(var(--b) * 160ms)}
.intro .boundary{animation:fade .5s ease both}
.gc-0{--gc:var(--g0)}.gc-1{--gc:var(--g1)}.gc-2{--gc:var(--g2)}.gc-3{--gc:var(--g3)}.gc-4{--gc:var(--g4)}.gc-5{--gc:var(--g5)}.gc-6{--gc:var(--g6)}.gc-7{--gc:var(--g7)}
.gframe .f-box{fill:var(--gc);fill-opacity:var(--g-fill);stroke:var(--gc);stroke-width:2}
.gframe.sketchy .f-box{stroke:none}
.gframe .ch-outline{stroke:var(--gc);stroke-width:2}
.gframe .f-chip{cursor:pointer}
.gframe .f-chip rect{fill:var(--panel);stroke:var(--gc);stroke-width:1.6}
.gframe .f-chip:focus-visible rect{stroke-width:3}
.gframe .f-dot{fill:var(--gc)}
.gframe .f-name{fill:var(--gc);font-weight:700}
.gframe .f-kind{fill:var(--muted);letter-spacing:.08em}
.intro .gframe{animation:fade .5s ease both}
@keyframes pop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
.hidden-step{opacity:0!important;transition:opacity .3s}
/* overlays */
.drawer{position:fixed;top:calc(var(--bar-h) + 12px);right:12px;bottom:12px;width:min(420px,calc(100vw - 24px));background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.18);transform:translateX(calc(100% + 24px));transition:transform .25s ease;z-index:30;overflow:auto;padding:20px}
.drawer.open{transform:none}
body.presenting .drawer{top:12px}
body.presenting .drawer.open:not(:hover){transform:translateX(calc(100% + 24px))}
body.presenting.reveal-right .drawer.open{transform:none}
.drawer .close{position:absolute;top:10px;right:12px;border:0;background:none;font-size:24px;cursor:pointer;color:var(--muted)}
.drawer h2{margin:0 28px 4px 0;font-size:20px}
.drawer .kind{color:var(--muted);margin-bottom:12px}
.drawer dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:12px 0}
.drawer dt{color:var(--muted)}
.drawer dd{margin:0}
.drawer h3{font-size:14px;margin:16px 0 6px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.drawer ul{margin:0;padding-left:18px}
.drawer li{margin:2px 0;cursor:pointer}
.dtabs{display:flex;gap:4px;margin:0 28px 12px 0;border-bottom:1px solid var(--line)}
.dtabs button{border:0;background:none;color:var(--muted);font:inherit;padding:6px 10px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px}
.dtabs button.on{color:var(--ink);border-bottom-color:var(--ink)}
.drawer .doc{overflow-wrap:anywhere}
.drawer .doc li{cursor:auto}
.drawer .doc img{max-inline-size:100%}
.drawer .doc pre{overflow:auto}
.chip{display:inline-block;padding:1px 8px;border-radius:99px;background:var(--bg);border:1px solid var(--line);font-size:13px;margin:2px 4px 2px 0}
.warn{color:var(--down)}
.caption{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 18px;font-size:18px;box-shadow:0 8px 30px rgba(0,0,0,.15);z-index:25;max-width:calc(100vw - 32px)}
.legibility{position:fixed;left:12px;bottom:12px;background:var(--panel);border:1px solid var(--down);color:var(--ink);border-radius:10px;padding:8px 12px;font-size:13px;z-index:24;max-width:min(520px,calc(100vw - 24px))}
.legend{position:absolute;left:12px;top:12px;background:color-mix(in srgb,var(--panel) 92%,transparent);border:1px solid var(--line);border-radius:12px;padding:10px 14px;font-size:14px;z-index:5}
.legend ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.legend li{display:flex;align-items:center;gap:8px}
.legend{max-height:calc(100% - 24px);overflow:auto}
.sw{display:inline-block;width:18px;height:14px;border-radius:3px;border:1px solid rgba(0,0,0,.25)}
.c4-person{background:var(--c4-person)}.c4-system{background:var(--c4-system)}.c4-container{background:var(--c4-container)}.c4-component{background:var(--c4-component)}.c4-external{background:var(--c4-external)}
.am-biz{background:var(--biz)}.am-app{background:var(--app)}.am-tech{background:var(--tech)}.am-mot{background:var(--mot)}.am-str{background:var(--str)}.am-impl{background:var(--impl)}.am-oth{background:var(--oth)}
.ln{display:inline-block;width:28px;border-top:2.4px solid var(--edge)}
.ln.dash,.ln.r-realization,.ln.r-influence,.ln.r-flow,.ln.derived{border-top-style:dashed}.ln.r-access{border-top-style:dotted}
.sheet{position:fixed;left:12px;right:12px;bottom:12px;max-height:55vh;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.2);z-index:28}
.sheet-head{position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:var(--panel);border-bottom:1px solid var(--line)}
.sheet-head button{border:1px solid var(--line);border-radius:8px;background:var(--bg);padding:4px 10px;cursor:pointer}
.sheet-body{padding:0 16px 16px;overflow-x:auto}
.sheet table{border-collapse:collapse;width:100%;font-size:14px}
.sheet th,.sheet td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}
.sheet tr{cursor:pointer}
.sheet tr:hover td{background:var(--bg)}
.tag-dependent{color:var(--up);font-weight:600}.tag-supporter{color:var(--down);font-weight:600}.tag-both{font-weight:600}
.export-menu{position:fixed;top:calc(var(--bar-h) + 6px);right:12px;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:6px;display:grid;gap:4px;z-index:40}
.export-menu button{border:0;background:none;padding:6px 12px;text-align:left;cursor:pointer;border-radius:6px}
.export-menu button:hover{background:var(--bg)}
.help{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(980px,calc(100vw - 32px));max-height:calc(100vh - 48px);overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px 24px;z-index:50;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.help .close{position:sticky;top:0;float:right;border:0;background:none;font-size:26px;cursor:pointer;color:var(--muted)}
.help h3{margin:18px 0 8px}
.gl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
.gl-entry{border:1px solid var(--line);border-radius:10px;padding:10px 14px;background:var(--bg)}
.gl-entry header{display:flex;align-items:center;gap:10px}
.gl-entry h4{margin:0;font-size:16px}
.gl-entry p{margin:6px 0;font-size:14px}
.gl-read{font-weight:600}
.gl-ex,.gl-not{color:var(--muted)}
.gl-derived{margin-top:10px}
.gl-faq dt{font-weight:700;margin-top:10px}
.gl-faq dd{margin:4px 0 0}
.help details{margin-top:10px}
.help summary{cursor:pointer;color:var(--muted)}
.flash{animation:flash 1.4s ease}
@keyframes flash{0%,40%{box-shadow:0 0 0 3px var(--focus)}100%{box-shadow:0 0 0 0 transparent}}
.linkish{border:0;background:none;padding:4px 0;color:var(--up);cursor:pointer;text-decoration:underline;font-size:14px}
.legend .sample,.gl-entry .sample{flex:0 0 auto;overflow:visible}
.legend li span{font-size:14px}
svg.defs{position:absolute;width:0;height:0;overflow:hidden}
/* hover preview + relation card */
.hovercard{position:fixed;z-index:45;width:max-content;max-width:min(440px,calc(100vw - 24px));background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 36px rgba(0,0,0,.22);padding:12px 16px;font-size:15px;line-height:1.45;pointer-events:none}
.hovercard.pinned{pointer-events:auto;border-color:var(--focus)}
.hovercard p{margin:4px 0}
.hc-kind{font-size:14px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.hc-sent{font-weight:700;font-size:17px}
.hc-read{color:var(--muted)}
.hc-imp{color:var(--down);font-weight:600}
.hc-der{font-style:italic}
.hovercard ul{margin:6px 0 0;padding-left:18px}
.edge .hit{cursor:help}
.previewing .node .shape,.previewing .node text,.previewing .node .icon,.previewing .node .ring,.previewing .edge{transition:opacity .15s}
.previewing .node:not(.pv) .shape,.previewing .node:not(.pv) text,.previewing .node:not(.pv) .icon{opacity:.4}
.previewing .node:not(.pv) .ring{opacity:.4}
.previewing .edge:not(.pv){opacity:.22}
.edge.pv .line{stroke-width:3.6}
.edge.pv .flow{opacity:.9;animation:march 1.1s linear infinite}
.edge.pv .elabel.on-demand{display:inline}
.node.pv-main .shape{filter:drop-shadow(0 0 9px var(--focus))}
.help ul{padding-left:18px;margin:8px 0 0}
kbd{border:1px solid var(--line);border-bottom-width:2px;border-radius:5px;padding:0 5px;font-size:13px}
@media (max-width:1400px){.brand{flex:0 1 22vw}.tools [data-act=flow],.tools [data-act=labels],.tools [data-act=legend],.tools [data-act=theme]{display:none}}
@media (max-width:900px){.brand span{display:none}.tools button:not(.primary):not([data-act=play]){display:none}}
@media (prefers-reduced-motion:reduce){.intro .node,.intro .edge,.intro .band,.intro .boundary,.intro .gframe{animation:none}body.flowing .edge .flow,.edge.pv .flow,.edge.up .flow,.edge.down .flow{animation:none}.edge.pv .flow{opacity:0}.flash{animation:none}}
`;

// Só nas páginas com mapa resumido: as demais ficam como sempre foram. As linhas do mapa não têm sentido, então o destaque
// usa uma cor só, no lugar do laranja de quem é usado.
export const SUMMARY_CSS = `
.summary-note{position:absolute;left:50%;top:12px;transform:translateX(-50%);max-width:calc(100% - 24px);background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--muted);border-radius:10px;padding:8px 14px;font-size:15px;font-weight:600;z-index:4}
.view:has(.summary-note) svg.diagram{height:calc(100% - 64px);margin-top:64px}
.view:has(.summary-note) .legend{top:64px;max-height:calc(100% - 76px)}
.edge.undirected{--down:var(--c4-system)}
`;

// Só nas páginas com pergunta sobre a própria visão (depois de SUMMARY_CSS: com mapa, a etiqueta fica abaixo da nota).
export const PENDING_CSS = `
.view-pending{position:absolute;left:12px;top:12px;max-width:min(420px,calc(100% - 24px));background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--pending);border-radius:10px;font-size:15px;z-index:6}
.view-pending summary{display:flex;align-items:center;gap:8px;padding:7px 12px;cursor:pointer;font-weight:600;list-style:none}
.view-pending summary::-webkit-details-marker{display:none}
.view-pending summary i{flex:0 0 auto;width:20px;height:20px;border-radius:50%;background:var(--pending);color:#1a1a1a;font-style:normal;font-weight:700;font-size:13px;display:grid;place-items:center}
.view-pending ul{display:none;margin:0;padding:0 14px 10px 32px}
.view-pending details[open]+ul,.view-pending:hover ul{display:block}
.view-pending li{margin-top:4px;overflow-wrap:anywhere}
.view:has(.view-pending) .legend{top:60px;max-height:calc(100% - 72px)}
.view:has(.summary-note) .view-pending{top:64px}
.view:has(.summary-note):has(.view-pending) .legend{top:112px;max-height:calc(100% - 124px)}
`;

// Só nas páginas em que alguma visão falhou. Fica à direita, longe do aviso de legibilidade, e a lista recolhe.
export const FAILED_CSS = `
.failed-views{position:fixed;right:12px;bottom:12px;max-width:min(420px,calc(100vw - 24px));max-height:30vh;overflow:auto;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-left:4px solid var(--down);border-radius:10px;padding:8px 14px;font-size:14px;z-index:23}
body.presenting .failed-views{display:none}
.failed-views summary{cursor:pointer;font-weight:600}
.failed-views ul{margin:6px 0 0;padding-left:18px}
.failed-views li{overflow-wrap:anywhere}
`;

// Only inside the GUI: frames that can be chosen, and what is on its way out while the person decides. The exported page stays as it is.
export const EMBED_CSS = `:root {--bar-h:0px}
.gframe.sel .f-box,.boundary.sel rect{stroke:var(--focus);stroke-width:5;stroke-dasharray:none}
.boundary .b-title[role]{cursor:pointer}
.boundary .b-title[role]:focus-visible{outline:3px solid var(--focus);outline-offset:4px}
.node.gone .shape,.gframe.gone .f-box,.boundary.gone rect{stroke:var(--removed);stroke-width:4;stroke-dasharray:none}
.edge.gone .line,.edge.gone .sk-edge,.node.gone .sk-line{stroke:var(--removed)}
.dimming .node.gone .shape,.dimming .node.gone text,.dimming .node.gone .icon,.dimming .edge.gone.gone.gone{opacity:1}
.picking .node,.picking .f-chip,.picking .b-title[role]{cursor:pointer}
.picking .edge{cursor:default}
.picking .node:not(.no-pick),.picking .gframe:not(.no-pick) .f-chip,.picking .boundary:not(.no-pick) .b-title{outline:2px dashed var(--focus);outline-offset:6px}
.picking .node:not(.no-pick):is(:hover,:focus-visible),.picking .gframe:not(.no-pick) .f-chip:hover,.picking .boundary:not(.no-pick) .b-title:hover{outline:4px solid var(--focus)}
.picking :is(.node,.f-chip,.b-title).pick-over{outline:4px solid var(--focus);outline-offset:6px}
.picking.dimming .node:not(.lit) .shape,.picking.dimming .node:not(.lit) text,.picking.dimming .node:not(.lit) .icon,.picking.dimming .node:not(.lit) .sk-fill,.picking.dimming .node:not(.lit) .sk-line{opacity:1}
.picking .node.no-pick{opacity:.35;cursor:default}
`;
