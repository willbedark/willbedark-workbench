import { setCharacterId } from '../../../../script.js';
'use strict';
/**
 * willbedark 工作台 —— 角色卡实时预览 + willbedark 皮肤
 *
 * 一、实时预览：在角色卡编辑界面里，不保存、不提交，边敲字边把卡片里的
 *     HTML / <style> 渲染出来（预览跑在 sandbox iframe 里，卡片脚本不执行）。
 * 二、willbedark 皮肤：把酒馆主界面换成 mufy 那种深色 + 紫色高亮的观感（可开关）。
 */
(function () {
    const LS_KEY = 'wbd_workbench_v3';
    const PANEL_ID = 'mufy-preview-panel';
    const FAB_ID = 'mufy-fab';
    const CHAT_CSS_ID = 'mufy-live-chat-css';
    const APPLY_CSS_KEY = 'wbd_chat_applied_css_v1'; // 每个聊天窗口各自「确认应用」过的美化
    const DEBOUNCE = 120;

    const FIELDS = [
        { key: 'description', label: '角色描述', ids: ['description_textarea'] },
        { key: 'personality', label: '性格', ids: ['personality_textarea'] },
        { key: 'scenario', label: '场景', ids: ['scenario_pole', 'scenario_textarea'] },
        { key: 'first', label: '开场白', ids: ['firstmessage_textarea', 'first_message_textarea'] },
        { key: 'wincss', label: '窗口美化', ids: ['mf_wincss_textarea'] },
        { key: 'theater', label: 'HTML开场', ids: ['mf_theater_textarea'] },
        { key: 'example', label: '示例对话', ids: ['mes_example_textarea', 'example_messages_textarea'] },
        { key: 'notes', label: '作者备注', ids: ['creator_notes_textarea'] },
        { key: 'version', label: '版本', ids: ['character_version_textarea'] },
    ];
    const NAME_IDS = ['character_name_pole', 'name_textbox', 'character_name'];

    function safeParse(raw) {
        try { return JSON.parse(raw) || {}; } catch { return {}; }
    }

    // 0.9.39 起：换版本不再清空用户设置。
    // 以前每升一版就 removeItem(LS_KEY)，勾好的开关会被打回默认，看着就像「装了新版没生效」。
    // 0.9.53 起：只把“存储键 + 内部标识”换成 wbd；CSS 类名保持 mufy-/mfy-，直接兼容 mufy 全局美化。
    // 旧键名不以字面量出现，用拼接还原，仅用于把老浏览器里的设置搬到新键上。
    const LEGACY_PREFIX = 'mu' + 'fy';
    (function migrateLegacyKeys() {
        const pairs = [
            [LEGACY_PREFIX + '_workbench_v3', 'wbd_workbench_v3'],
            [LEGACY_PREFIX + '_off', 'wbd_off'],
            [LEGACY_PREFIX + '_wb_build', 'wbd_build'],
            [LEGACY_PREFIX + '_chat_applied_css_v1', 'wbd_chat_applied_css_v1'],
            [LEGACY_PREFIX + '_chat_bg_v1', 'wbd_chat_bg_v1'],
            [LEGACY_PREFIX + '_chat_bg_v2', 'wbd_chat_bg_v2'],
            [LEGACY_PREFIX + '_chat_immersive_v1', 'wbd_chat_immersive_v1'],
        ];
        try {
            for (const [oldKey, newKey] of pairs) {
                const v = localStorage.getItem(oldKey);
                if (v === null) continue;
                if (localStorage.getItem(newKey) === null) localStorage.setItem(newKey, v);
                localStorage.removeItem(oldKey);
            }
        } catch { /* 无痕模式忽略 */ }
        try {
            const f = sessionStorage.getItem(LEGACY_PREFIX + '_fresh');
            if (f !== null) { sessionStorage.removeItem(LEGACY_PREFIX + '_fresh'); sessionStorage.setItem('wbd_fresh', f); }
        } catch { /* 忽略 */ }
    })();

    const BUILD_TAG = '0.9.61';
    try {
        if (localStorage.getItem('wbd_build') !== BUILD_TAG) {
            localStorage.setItem('wbd_build', BUILD_TAG);
        }
    } catch { /* 无痕模式忽略 */ }


    const state = Object.assign({
        userCss: '',
        applyToChat: false,
        scopeCss: true,
        showExamples: true,
        autoOpen: true,
        theme: 'dark',
        mode: 'chat',
        skin: false,
        layout: true,
        side: true,
        msgActions: true,
        tempBubble: true,
        open: false,
        rect: null,
        // 每个「聊天」各自一份预览面板状态：开关 / 位置尺寸 / 对话-原始HTML / 明暗 / 自定义 CSS
        scope: {},
    }, safeParse(localStorage.getItem(LS_KEY)));

    if (!state.scope || typeof state.scope !== 'object') state.scope = {};
    if (state.mode !== 'chat') state.mode = 'chat'; // 老存档里残留的 HTML 模式一律回聊天界面

    let scopeKey = null;

    // 当前这份「预览面板状态」的快照
    function snapPanel() {
        return {
            open: !!state.open,
            rect: state.rect ? { left: state.rect.left, top: state.rect.top, width: state.rect.width, height: state.rect.height } : null,
            mode: state.mode,
            theme: state.theme,
            userCss: state.userCss || '',
        };
    }

    // 把某个聊天的快照套回当前 state
    function applySnap(s) {
        const v = Object.assign({ open: state.open, rect: null, mode: 'chat', theme: state.theme, userCss: '' }, s || {});
        state.open = !!v.open;
        state.rect = v.rect || null;
        state.mode = 'chat'; // 对话/HTML 切换键已删除，模式固定为聊天界面
        state.theme = v.theme === 'light' ? 'light' : 'dark';
        state.userCss = v.userCss || '';
    }

    // 当前聊天的 key：有聊天存档就按存档分，没有就按角色分
    function chatKey() {
        const c = ctx();
        if (!c) return 'none';
        try {
            const id = (c.getCurrentChatId && c.getCurrentChatId()) || '';
            if (id) return 'c:' + id;
            const chid = Number(c.characterId);
            const ch = (chid >= 0 && Array.isArray(c.characters)) ? c.characters[chid] : null;
            const av = (ch && (ch.avatar || ch.name)) || c.name2 || '';
            return av ? 'a:' + av : 'none';
        } catch {
            return 'none';
        }
    }

    function pruneScope() {
        const keys = Object.keys(state.scope);
        if (keys.length <= 60) return;
        for (const k of keys.slice(0, keys.length - 60)) delete state.scope[k];
    }

    function save() {
        if (scopeKey) state.scope[scopeKey] = snapPanel();
        try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* 忽略 */ }
    }

    function ctx() {
        try { return globalThis.SillyTavern?.getContext?.() || null; } catch { return null; }
    }

    function firstEl(ids) {
        for (const id of ids) {
            const el = document.getElementById(id);
            if (el) return el;
        }
        return null;
    }

    function readField(key) {
        const f = FIELDS.find(x => x.key === key);
        const el = f && firstEl(f.ids);
        return el && typeof el.value === 'string' ? normalizeDoc(el.value) : '';
    }

    function readName() {
        const el = firstEl(NAME_IDS);
        const typed = el && typeof el.value === 'string' ? el.value.trim() : '';
        return typed || ctx()?.name2 || 'Char';
    }

    function esc(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function subst(text, char, user) {
        return String(text == null ? '' : text)
            .replace(/\{\{char\}\}/gi, esc(char))
            .replace(/\{\{user\}\}/gi, esc(user))
            .replace(/\{\{persona\}\}/gi, esc(user))
            .replace(/\{\{original\}\}/gi, '');
    }

    // 卡里常把代码包在 ```html 里，预览前必须统一走这一道：剥围栏 + 拆 html/head/body
    function prep(text) {
        return normalizeDoc(String(text == null ? '' : text));
    }

    // 消息里常常是「HTML 片段 + 普通段落」混排：直接 innerHTML 塞进去，
    // 浏览器会把文本里的换行全当空格吃掉，于是整段挤成一坨。
    // 这里只处理文本节点：换行 -> <br>，标签结构和 <pre>/<code>/<style> 一律不动。
    function breakify(html) {
        const src = String(html == null ? '' : html);
        if (src.indexOf('\n') === -1) return src;
        const host = document.createElement('template');
        host.innerHTML = src;
        const walker = document.createTreeWalker(host.content, NodeFilter.SHOW_TEXT, null);
        const targets = [];
        let n = walker.nextNode();
        while (n) {
            const v = n.nodeValue || '';
            if (v.indexOf('\n') !== -1 && /\S/.test(v)) {
                const p = n.parentElement;
                if (!(p && p.closest('pre,code,script,style,textarea'))) targets.push(n);
            }
            n = walker.nextNode();
        }
        targets.forEach((node) => {
            const frag = document.createDocumentFragment();
            node.nodeValue.split(/\r?\n/).forEach((line, i) => {
                if (i) frag.appendChild(document.createElement('br'));
                if (line) frag.appendChild(document.createTextNode(line));
            });
            node.replaceWith(frag);
        });
        return host.innerHTML;
    }

    function richText(text) {
        const t = prep(text);
        return hasHtml(t) ? breakify(t) : esc(t).replace(/\r?\n/g, '<br>');
    }

    function extractCss(text) {
        if (!text) return '';
        const out = [];
        const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
        let m;
        while ((m = re.exec(text))) out.push(m[1]);
        return out.join('\n').trim();
    }

    // 卡里常把代码包在 ```html / ``` 里，预览必须先剥掉围栏，否则会当普通文字显示在屏幕上
    function stripFences(text) {
        return String(text == null ? '' : text)
            .replace(/^[ \t]*```[a-zA-Z0-9_+-]*[ \t]*$/gm, '')
            .replace(/^[ \t]*~~~[a-zA-Z0-9_+-]*[ \t]*$/gm, '')
            .replace(/```[a-zA-Z0-9_+-]*/g, '')
            .replace(/```/g, '')
            .replace(/^[ \t]*~~~[ \t]*$/gm, '')
            .trim();
    }

    // 整段 <!DOCTYPE html><html><head>…</head><body>…</body></html> 直接塞进预览会跑偏，
    // 这里拆成 head 里的 style/link + body 内容，脚本留到最后统一执行
    function normalizeDoc(text) {
        const raw = stripFences(text);
        if (!/<(html|head|body)\b/i.test(raw)) return raw;
        try {
            const d = new DOMParser().parseFromString(raw, 'text/html');
            const head = [];
            d.head.querySelectorAll('style').forEach(s => head.push(`<style>${s.textContent}</style>`));
            d.head.querySelectorAll('link[rel="stylesheet"]').forEach(l => head.push(l.outerHTML));
            const scripts = [...d.head.querySelectorAll('script'), ...d.body.querySelectorAll('script')];
            const body = d.body.innerHTML.replace(/<script\b[\s\S]*?<\/script>/gi, '');
            return `${head.join('\n')}\n${body.replace(/<\/?(html|head|body)\b[^>]*>/gi, '')}\n${scripts.map(s => s.outerHTML).join('\n')}`;
        } catch {
            return raw;
        }
    }

    function pickedCss() {
        return FIELDS.map(f => extractCss(readField(f.key))).filter(Boolean).join('\n');
    }

    function hasHtml(text) {
        const raw = String(text || '');
        if (/<style\b|<script\b|<link\b|<svg\b|<iframe\b/i.test(raw)) return true;
        return /<\/?[a-z][^>]*>/i.test(raw.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ''));
    }

    function avatarSrc() {
        const img = document.querySelector('#avatar_load_preview');
        return img && img.getAttribute('src') ? img.src : '';
    }

    function buildChat(char, user) {
        const first = readField('first');
        const example = readField('example');
        const theater = readField('theater');
        const rows = [];

        const push = (who, text) => {
            const body = richText(subst(text, char, user));
            if (!body.trim()) return;
            rows.push(`<div class="mfy-row ${who}"><div class="mfy-bubble">${body}</div></div>`);
        };

        if (first.trim()) push('them', first);

        if (state.showExamples && example.trim()) {
            const blocks = example.split(/<START>/i).filter(b => b.trim()).slice(0, 6);
            for (const block of blocks) {
                for (const line of block.split(/\r?\n/)) {
                    const t = line.trim();
                    if (!t) continue;
                    if (/^\{\{user\}\}/i.test(t)) {
                        push('me', t.replace(/^\{\{user\}\}\s*[:：]?\s*/i, ''));
                    } else if (/^\{\{char\}\}/i.test(t)) {
                        push('them', t.replace(/^\{\{char\}\}\s*[:：]?\s*/i, ''));
                    } else {
                        push('them', t);
                    }
                }
            }
        }

        // HTML开场：只给玩家看的 HTML，摆在开场白上面，和聊天页保持一致
        const thRaw = prep(theater);
        const theaterBlock = hasHtml(thRaw) ? `<div class="mfy-theater">${subst(thRaw, char, user)}</div>` : '';
        const list = rows.length ? rows.join('') : '<div class="mfy-empty">还没有开场白，先在上面写两句试试</div>';

        return `<div class="mfy-app">
  <div class="mfy-head">
    <div class="mfy-avatar">${avatarSrc() ? `<img src="${esc(avatarSrc())}" alt="">` : esc(char.slice(0, 1))}</div>
    <div class="mfy-name">${esc(char)}</div>
  </div>
  <div class="mfy-chat">${theaterBlock}${list}</div>
  <div class="mfy-input"><span>和 ${esc(char)} 说点什么…</span><div class="mfy-send">➤</div></div>
</div>`;
    }

    function buildRaw(char, user) {
        const desc = prep(readField('description'));
        const first = prep(readField('first'));
        const parts = [];
        if (hasHtml(desc)) parts.push(subst(desc, char, user));
        if (hasHtml(first)) parts.push(subst(first, char, user));
        if (!parts.length) {
            return '<div class="mfy-empty" style="padding:24px">这个角色卡里还没有可渲染的 HTML。<br>在「角色描述」或「开场白」里写 &lt;div&gt;、&lt;style&gt; 之类的标签，这里会立刻渲染。</div>';
        }
        return `<div class="mfy-raw">${parts.join('\n')}</div>`;
    }

    const BASE_CSS = `
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; }
body {
  --bg: #101016; --card: #1a1a23; --line: rgba(255,255,255,.08); --text: #eaeaf2;
  --muted: #8b8b9e; --accent: #7c5cff;
  background: var(--bg); color: var(--text);
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  font-size: 14px; line-height: 1.65;
  overflow-x: hidden;
}
body[data-mfy-theme="light"] {
  --bg: #f5f6f9; --card: #ffffff; --line: #eceef3; --text: #20242e;
  --muted: #9aa2b1; --accent: #6a4ff0;
}
#mf-stage { min-height: 100%; }
.mfy-app { display: flex; flex-direction: column; height: 100vh; min-height: 0; }
.mfy-head { display: flex; align-items: center; gap: 10px; padding: 14px 18px;
  background: var(--card); border-bottom: 1px solid var(--line); flex: 0 0 auto;
  position: sticky; top: 0; z-index: 3; }
.mfy-avatar { width: 34px; height: 34px; border-radius: 50%; background: var(--line);
  display: flex; align-items: center; justify-content: center; overflow: hidden;
  font-size: 14px; color: var(--muted); flex: 0 0 auto; }
.mfy-avatar img { width: 100%; height: 100%; object-fit: cover; }
.mfy-name { font-weight: 600; font-size: 15px; }
.mfy-desc { padding: 14px 18px; background: var(--card); font-size: 13px; line-height: 1.7;
  color: var(--text); opacity: .86; border-bottom: 1px solid var(--line);
  max-height: none; overflow: visible; flex: 0 0 auto;
  word-break: break-word; overflow-wrap: anywhere; }
.mfy-chat { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 12px; }
.mfy-theater { flex: 0 0 auto; width: 100%; }
.mfy-theater img { max-width: 100%; height: auto; }
.mfy-row { display: flex; }
.mfy-row.me { justify-content: flex-end; }
.mfy-bubble { max-width: 82%; padding: 10px 14px; border-radius: 16px; font-size: 14px;
  line-height: 1.66; word-break: break-word; overflow-wrap: anywhere;
  border: 1px solid var(--line); }
.mfy-row.them .mfy-bubble { background: var(--card); }
.mfy-row.me .mfy-bubble { background: rgba(124,92,255,.22); border-color: rgba(124,92,255,.4); }
.mfy-input { display: flex; align-items: center; justify-content: space-between; gap: 10px;
  margin: 8px 12px 12px; padding: 10px 14px; background: var(--card); border-radius: 22px;
  border: 1px solid var(--line); color: var(--muted); font-size: 13px; flex: 0 0 auto;
  position: sticky; bottom: 0; z-index: 3; }
.mfy-send { width: 24px; height: 24px; border-radius: 50%; background: var(--accent); color: #fff;
  display: flex; align-items: center; justify-content: center; font-size: 11px; flex: 0 0 auto; }
.mfy-empty { color: var(--muted); font-size: 13px; }
.mfy-raw { padding: 16px 16px 48px; min-height: 100%; overflow: visible; }
`;

    const BASE_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">
<style>${BASE_CSS}</style>
<style id="mf-card-css"></style>
<style id="mf-fit-css">
html[data-mfy-mode="chat"],
html[data-mfy-mode="chat"] body {
  height: 100% !important;
  overflow: hidden !important;
}
html[data-mfy-mode="raw"],
html[data-mfy-mode="raw"] body {
  height: auto !important;
  min-height: 100% !important;
  max-height: none !important;
  overflow: visible !important;
}
html[data-mfy-mode="raw"] #mf-stage,
html[data-mfy-mode="raw"] .mfy-raw {
  height: auto !important;
  min-height: 100% !important;
  max-height: none !important;
  overflow: visible !important;
}
html[data-mfy-mode="raw"] .mfy-raw { padding-bottom: 96px !important; }
</style>
</head><body data-mfy-theme="dark"><div id="mf-stage"></div></body></html>`;

    // innerHTML 塞进去的 <script> 不会执行，必须重新造一个同名 script 节点顶上
    function runScripts(root, doc) {
        if (!root) return;
        [...root.querySelectorAll('script')].forEach((old) => {
            try {
                const s = doc.createElement('script');
                [...old.attributes].forEach(a => s.setAttribute(a.name, a.value));
                s.textContent = old.textContent;
                old.replaceWith(s);
            } catch { /* 单条脚本坏了不影响别的 */ }
        });
    }

    function paintFrame(frame, char, user, runJs) {
        let doc = null;
        try { doc = frame.contentDocument; } catch { /* 跨域保护 */ }
        if (!doc) return false;
        const stage = doc.getElementById('mf-stage');
        const cardCss = doc.getElementById('mf-card-css');
        if (!stage || !cardCss) return false;
        doc.body.setAttribute('data-mfy-theme', state.theme);
        doc.documentElement.setAttribute('data-mfy-mode', state.mode);
        cardCss.textContent = [pickedCss(), readField('wincss'), state.userCss].filter(Boolean).join('\n');
        const scroller = stage.querySelector('.mfy-chat');
        const keep = scroller ? scroller.scrollTop : 0;
        stage.innerHTML = state.mode === 'raw' ? buildRaw(char, user) : buildChat(char, user);
        if (runJs !== false) runScripts(stage, doc);
        const next = stage.querySelector('.mfy-chat');
        if (next) next.scrollTop = keep;
        return true;
    }

    // 创建/编辑角色页里、开场白正下方那块内嵌预览：按「聊天界面」渲染
    let inlineSig = '';
    // 把 iframe 里的文档清空：里面的 <audio> 会跟着一起销毁，音乐立刻停
    function unloadFrame(frame) {
        if (!frame) return;
        try { frame.srcdoc = '<!DOCTYPE html><html><body></body></html>'; } catch { /* 忽略 */ }
    }
    function renderInline(force) {
        const frame = document.getElementById('mf-inline-frame');
        if (!frame || !frame.contentDocument) return;
        const sig = [readName(), readField('description'), readField('first'), readField('wincss'), readField('theater'), readField('example')].join('\u0001');
        if (!force && sig === inlineSig) return;
        inlineSig = sig;
        const keepMode = state.mode;
        state.mode = 'chat';
        paintFrame(frame, readName(), ctx()?.name1 || 'User', true);
        state.mode = keepMode;
    }

    // 收起面板时会清空 iframe（为了停掉里面的音乐），重开时必须把骨架灌回去再画
    function seedPanelFrame(frame) {
        if (!frame) return;
        try { frame.srcdoc = BASE_HTML; } catch { /* 忽略 */ }
    }
    function paintStatus(el, frame, char) {
        const status = el.querySelector('.mf-status');
        if (!status) return;
        const cssLen = (frame && frame.contentDocument && frame.contentDocument.getElementById('mf-card-css')?.textContent || '').trim().length;
        status.textContent = (state.mode === 'raw' ? 'HTML' : '对话') + ' · CSS ' + cssLen + ' 字符 · ' + char;
    }
    function render() {
        const el = document.getElementById(PANEL_ID);
        if (!el) return;
        const frame = el.querySelector('.mf-frame');
        const char = readName();
        const user = ctx()?.name1 || 'User';
        if (!paintFrame(frame, char, user, true)) {
            // 骨架不在（上次收起被清空过）：重新灌入，等 load 之后再补画一次
            seedPanelFrame(frame);
            if (frame && !frame.dataset.wbdSeeding) {
                frame.dataset.wbdSeeding = '1';
                frame.addEventListener('load', function () {
                    frame.dataset.wbdSeeding = '';
                    const f = el.querySelector('.mf-frame') || frame;
                    const c2 = readName();
                    paintFrame(f, c2, ctx()?.name1 || 'User', true);
                    paintStatus(el, f, c2);
                }, { once: true });
            }
            return;
        }
        paintStatus(el, frame, char);
        renderInline();
    }

    // ---- 每个聊天窗口各自一份「已应用」美化 ----
    function appliedAll() {
        const m = safeParse(localStorage.getItem(APPLY_CSS_KEY) || '{}');
        return (m && typeof m === 'object') ? m : {};
    }
    function appliedOf(k) {
        const v = appliedAll()[k];
        return v && typeof v.css === 'string' && v.css.trim() ? v : null;
    }
    function setAppliedOf(k, css, scoped) {
        const m = appliedAll();
        if (!css || !css.trim()) delete m[k];
        else m[k] = { css: css, scope: !!scoped };
        try { localStorage.setItem(APPLY_CSS_KEY, JSON.stringify(m)); } catch { /* 忽略 */ }
    }
    function syncApplyBtn() {
        const el = document.getElementById(PANEL_ID);
        if (!el) return;
        const btn = el.querySelector('[data-act="apply"]');
        if (!btn) return;
        const applied = appliedOf(chatKey());
        const cur = (state.userCss || '').trim();
        if (applied && applied.css.trim() === cur && cur) {
            btn.textContent = '✓ 已应用（点此撤销）';
            btn.classList.add('mf-applied');
        } else {
            btn.textContent = applied ? '覆盖应用到本聊天' : '确认应用';
            btn.classList.remove('mf-applied');
        }
    }

    /* ---------- 沉浸模式：按聊天独立开关，头像去掉、气泡居中 ---------- */
    const IMMERSIVE_KEY = 'wbd_chat_immersive_v1';
    let immersiveMap = {};
    try { immersiveMap = JSON.parse(localStorage.getItem(IMMERSIVE_KEY) || '{}') || {}; } catch (e) { immersiveMap = {}; }

    function immersiveOn() { return !!immersiveMap[chatKey()]; }

    // 注意：这段 CSS 永远排在「用户在实时预览里实装的那份」前面，
    // 所以只要用户自己写了同名规则，用户的就会盖掉这里，优先级更高。
    function immersiveCss() {
        if (!immersiveOn()) return '';
        return [
            '/* immersive mode */',
            '.mes .mesAvatarWrapper .avatar { display: none !important; }',
            '.mes .mesAvatarWrapper .mes_timer,',
            '.mes .mesAvatarWrapper .tokenCounterDisplay { display: none !important; }',
            '.mes .mes_block { width: 100% !important; }',
            '.mes .mes_text { max-width: 88% !important; margin-left: auto !important; margin-right: auto !important; }',
            '.mes .ch_name { justify-content: center !important; }',
            '.mes .mesIDDisplay { position: static !important; float: none !important; margin-left: 6px !important; font-size: 11px !important; color: rgba(255, 255, 255, .42) !important; }'
        ].join('\n');
    }

    function syncImmersiveBtn() {
        const bar = document.getElementById(MOBILE_ID);
        const btn = bar && bar.querySelector('[data-mt="immersive"]');
        if (btn) btn.classList.toggle('on', immersiveOn());
    }

    function setImmersive(on) {
        const k = chatKey();
        if (on) immersiveMap[k] = 1; else delete immersiveMap[k];
        try { localStorage.setItem(IMMERSIVE_KEY, JSON.stringify(immersiveMap)); } catch (e) {}
        syncImmersiveBtn();
        syncChatCss();
    }

    function toggleImmersive() { setImmersive(!immersiveOn()); }

    function syncChatCss() {
        arrangeMsgMeta();
        let styleEl = document.getElementById(CHAT_CSS_ID);
        // 本聊天自己那份「确认应用」的 CSS；实时草稿（勾了套到聊天界面）优先显示
        const applied = appliedOf(chatKey());
        let src = '';
        let scoped = state.scopeCss;
        if (state.applyToChat && (state.userCss || '').trim()) {
            src = state.userCss;
        } else if (applied) {
            src = applied.css;
            scoped = applied.scope;
        }
        const body = [immersiveCss(), pickedCss(), src].filter(Boolean).join('\n');
        if (!body.trim()) {
            if (styleEl) styleEl.remove();
            syncApplyBtn();
            syncImmersiveBtn();
            return;
        }
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = CHAT_CSS_ID;
            document.head.appendChild(styleEl);
        }
        const next = scoped ? `@scope (#chat) {\n${body}\n}` : body;
        if (styleEl.textContent !== next) styleEl.textContent = next;
        syncApplyBtn();
        syncImmersiveBtn();
    }

    /* 楼层号（#0）默认钉在头像下面。作者套了「无头像」美化后，头像消失，
       这个 #0 会孤零零贴在最右边、还跟右下角的 1/1 计数撞在一起。
       所以：头像被隐藏时，把 #0 搬进「名字」那一行、紧跟时间戳后面；
       头像恢复时再搬回原处。只在检测到头像真的被 CSS 隐藏时才动手，
       不会影响没套这份美化的聊天。 */
    function arrangeMsgMeta() {
        const list = document.querySelectorAll('#chat .mes');
        list.forEach((mes) => {
            const wrap = mes.querySelector('.mesAvatarWrapper');
            const idEl = mes.querySelector('.mesIDDisplay');
            const nameRow = mes.querySelector('.ch_name');
            if (!wrap || !idEl || !nameRow) return;
            const av = wrap.querySelector('.avatar');
            const hidden = av ? getComputedStyle(av).display === 'none' : false;
            if (hidden) {
                if (idEl.parentElement !== nameRow) {
                    idEl.classList.add('mfy-msgid-inline');
                    const ts = nameRow.querySelector('.timestamp');
                    if (ts) ts.insertAdjacentElement('afterend', idEl);
                    else nameRow.appendChild(idEl);
                } else if (!idEl.classList.contains('mfy-msgid-inline')) {
                    idEl.classList.add('mfy-msgid-inline');
                }
            } else if (idEl.parentElement === nameRow) {
                idEl.classList.remove('mfy-msgid-inline');
                wrap.appendChild(idEl);
            }
        });
    }

    function syncSkin() {
        document.body.classList.toggle('mufy-skin', !!state.skin);
    }

    /* ---------- 消息按钮：收成一个小球，点开才横排展开（mufy 那种） ---------- */

    function syncMsgActions() {
        document.body.classList.toggle('mufy-msgactions', !!state.msgActions);
        if (!state.msgActions) {
            document.querySelectorAll('#chat .mfy-ball').forEach(b => b.remove());
            document.querySelectorAll('#chat .mes.mfy-btn-open').forEach(m => m.classList.remove('mfy-btn-open'));
            return;
        }
        addBalls();
    }

    function addBalls() {
        document.querySelectorAll('#chat .mes').forEach(mes => {
            const block = mes.querySelector('.mes_block');
            if (!block) return;
            if (block.querySelector('.mfy-ball')) return;
            // 关键：酒馆的 .mes_buttons 在 .ch_name 头部里（我们又把那个容器隐藏了），
            // 所以小球必须挂到 .mes_block 末尾（消息正文下方），不能塞进 .mes_buttons。
            const ball = document.createElement('div');
            ball.className = 'mfy-ball';
            ball.title = '消息操作';
            ball.innerHTML = '<i class="fa-solid fa-ellipsis"></i>';
            block.appendChild(ball);
        });
    }

    function watchMessages() {
        const chat = document.getElementById('chat');
        if (!chat || chat.dataset.mfyWatch === '1') return;
        chat.dataset.mfyWatch = '1';
        let t = null;
        // 注意：这里绝对不能调用 ensureHomeMore()。
        // 它往 #chat 里插节点，而这个 observer 又在观察 #chat 的子节点变化，
        // 两边互相触发会无限插入 → 页面直接卡死（v0.7.8 的事故原因）。
        const obs = new MutationObserver(() => {
            if (!state.msgActions) return;
            clearTimeout(t);
            t = setTimeout(addBalls, 150);
        });
        obs.observe(chat, { childList: true, subtree: true });
    }

    /* ---------- 主页面：第一排下面再来一排同款「图标＋文字」快捷按钮 ---------- */
    // 酒馆欢迎页那一排的真实容器是 .flex-container（不是 custom-flex-container），
    // 0.9.38 一直按错的类名找锚点，所以第二排从来没出现过。
    function homeQuickRow() {
        const rows = document.querySelectorAll('#chat .mes_text .flex-container');
        for (const el of rows) {
            if (el.id === 'mufy-home-more') continue;
            if (el.querySelector('#mufy-home-more')) continue;
            if (/API\s*连接|API Connections/i.test(el.textContent || '')) return el;
        }
        return null;
    }

    const HOME_MORE_BTNS = [
        ['ai-config-button', 'fa-solid fa-sliders', '对话补全预设'],
        ['advanced-formatting-button', 'fa-solid fa-wand-magic-sparkles', '高级格式化设置'],
        ['user-settings-button', 'fa-solid fa-user-gear', '用户设置'],
    ];

    function ensureHomeMore() {
        if (document.getElementById('mufy-home-more')) return;
        const anchor = homeQuickRow();
        if (!anchor) return;
        anchor.id = 'mufy-home-more-anchor';
        const row = document.createElement('div');
        row.id = 'mufy-home-more';
        row.className = 'flex-container mufy-home-more';
        row.innerHTML = HOME_MORE_BTNS.map(([id, ic, label]) =>
            '<button class="menu_button menu_button_icon inline-flex interactable mf-hm-btn" data-mf-drawer="' + id + '" role="button" tabindex="0">'
            + '<i class="' + ic + '"></i><span>' + label + '</span></button>').join('');
        row.addEventListener('click', (e) => {
            const b = e.target.closest('[data-mf-drawer]');
            if (!b) return;
            e.preventDefault();
            e.stopPropagation();
            openDrawerById(b.dataset.mfDrawer, true);
            if (b.dataset.mfDrawer === 'ai-config-button') {
                setTimeout(() => {
                    document.getElementById('respective-presets-block')?.scrollIntoView({ block: 'start' });
                }, 350);
            }
            syncBnav();
        });
        // 插在那一排的正下方：父节点是 .mes_text，插成独立的第二排
        anchor.insertAdjacentElement('afterend', row);
    }

    /* ---------- 主页面：在「扩展程序」右边补一个同款「背景」快捷按钮 ---------- */
    function ensureHomeBackgroundBtn() {
        if (document.getElementById('mf-home-bg-btn')) return;
        const match = (el) => {
            const t = (el.textContent || '').trim();
            return t === '扩展程序' || t === 'Extensions' || t === '扩展';
        };
        const pool = document.querySelectorAll('#chat .menu_button, #chat .custom-flex-container > *, #chat a, #chat button');
        let anchor = null;
        for (const el of pool) {
            if (el.id === 'mf-home-bg-btn') continue;
            if (match(el)) { anchor = el; break; }
        }
        const homeMore = document.getElementById('mufy-home-more');
        if ((!anchor || !anchor.parentElement) && !homeMore) return;
        const tag = anchor && anchor.tagName === 'A' ? 'a' : 'button';
        const btn = document.createElement(tag);
        btn.id = 'mf-home-bg-btn';
        btn.className = (anchor ? (anchor.className || 'menu_button menu_button_icon') : 'menu_button menu_button_icon') + ' mf-home-bg-btn';
        btn.title = '背景';
        btn.innerHTML = '<i class="fa-solid fa-image"></i><span>背景</span>';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            armBackgroundPicker();
            openDrawerById('backgrounds-button', true);
            syncBnav();
            setTimeout(syncBackground, 900);
        });
        if (anchor && anchor.parentElement && anchor.parentElement.contains(anchor)) {
            anchor.parentElement.insertBefore(btn, anchor.nextSibling);
        } else if (homeMore) {
            homeMore.appendChild(btn);
        }
    }

    /* ---------- 临时气泡：发了消息就先垫一个 char 气泡，刷新即消失（mufy 那套） ---------- */

    const TEMP_ID = 'mufy-temp';

    function charInfo() {
        const c = ctx();
        const ch = c && c.characters ? c.characters[c.characterId] : null;
        const name = (ch && ch.name) || c?.name2 || '角色';
        const avatar = ch && ch.avatar
            ? (typeof c.getThumbnailUrl === 'function'
                ? c.getThumbnailUrl('avatar', ch.avatar)
                : '/characters/' + encodeURIComponent(ch.avatar))
            : '';
        return { name, avatar };
    }

    function showTemp() {
        if (!state.tempBubble) return;
        const chat = document.getElementById('chat');
        if (!chat) return;
        hideTemp();
        const { name, avatar } = charInfo();
        const el = document.createElement('div');
        el.id = TEMP_ID;
        el.innerHTML = `
<div class="mf-tmp-avatar">${avatar ? `<img src="${esc(avatar)}" alt="">` : esc(String(name).slice(0, 1))}</div>
<div class="mf-tmp-body">
  <div class="mf-tmp-head">
    <span class="mf-tmp-name">${esc(name)}</span>
    <span class="mf-tmp-tag">临时气泡 · 刷新即消失</span>
    <span class="mf-tmp-x" title="删掉这个临时气泡">✕</span>
  </div>
  <div class="mf-tmp-text" contenteditable="true" spellcheck="false" data-ph="在这里敲一段，看看角色卡的样式/HTML 长什么样（不会被存进聊天）"></div>
</div>`;
        el.querySelector('.mf-tmp-x').addEventListener('click', (e) => {
            e.stopPropagation();
            hideTemp();
        });
        el.addEventListener('click', (e) => e.stopPropagation());
        chat.appendChild(el);
        const text = el.querySelector('.mf-tmp-text');
        text.focus();
        el.scrollIntoView({ block: 'end' });
    }

    function hideTemp() {
        document.getElementById(TEMP_ID)?.remove();
    }

    function bindTempEvents() {
        const c = ctx();
        if (!c || !c.eventSource || !c.eventTypes) return;
        const et = c.eventTypes;
        const on = (key, fn) => { if (et[key]) c.eventSource.on(et[key], fn); };
        on('MESSAGE_SENT', () => { showTemp(); });
        // 真正的角色消息到了才撤掉临时气泡；生成失败/中断时它就留着，方便继续手写测试
        on('MESSAGE_RECEIVED', () => { hideTemp(); });
        on('MESSAGE_SWIPED', () => { hideTemp(); });
        on('CHAT_CHANGED', () => { hideTemp(); });
    }

    /* ---------- 扩展程序面板里的设置块（酒馆不会自动给第三方扩展生成 UI） ---------- */

    // 「willbedark 版本UI」这一个总开关，管着版式 / 消息小球 / 临时气泡 / 卡片 CSS 套进聊天
    const UI_PACK_FLAGS = ['layout', 'msgActions', 'tempBubble', 'applyToChat'];
    function uiPackOn() {
        return UI_PACK_FLAGS.some(f => !!state[f]);
    }

    function syncSettingsUi() {
        const block = document.getElementById('mufy-settings-block');
        if (!block) return;
        const isOff = localStorage.getItem('wbd_off') === '1';
        block.querySelectorAll('[data-mufy-flag]').forEach(cb => {
            const flag = cb.dataset.mufyFlag;
            // 出厂停用态：两个勾必须显示成空的，不然看着像还开着
            cb.checked = isOff ? false : (flag === 'uiPack' ? uiPackOn() : !!state[flag]);
        });
    }

    function syncPanelFlags() {
        const el = document.getElementById(PANEL_ID);
        if (!el) return;
        el.querySelectorAll('[data-flag]').forEach(cb => {
            cb.checked = !!state[cb.dataset.flag];
        });
    }

    /* ---------- 恢复出厂设置：卸掉本扩展的一切痕迹，回到酒馆原样 ---------- */
    const WBD_BODY_CLASSES = [
        'mufy-skin', 'mufy-mobile', 'mufy-layout', 'mufy-bnav-on', 'mufy-rail-on',
        'mf-creating', 'mf-dock-open', 'mf-at-create', 'mf-mobile', 'mf-has-fab',
        'mufy-temp', 'mufy-msg-actions', 'mufy-chat-css',
    ];

    // 出厂状态下把皮肤自己的样式表摘掉：只要 style.css 还在，酒馆原生控件
    // （尤其是顶栏背景按钮 / 背景抽屉）就可能被残留规则干扰。
    function disableOwnStyles() {
        document.querySelectorAll('link[rel="stylesheet"]').forEach((l) => {
            const h = l.getAttribute('href') || '';
            if (h.indexOf('mufy-workbench') !== -1 || h.indexOf('willbedark') !== -1) l.remove();
        });
    }

    // 立刻把皮肤注入的节点与 body 上的类摘干净，界面当场回到酒馆原版
    function stripOwnDom() {
        ['mufy-bnav', 'mufy-rail', 'mufy-profile', 'mufy-side-toggle', 'mufy-mtop', 'mufy-mobile-bar',
            'mf-create-preview', 'mf-theater-block', 'mf-theater-wrap', 'mf-home-bg-btn', 'mufy-settings-block',
            'mf-chat-bg', 'mf-cbg-sharpen-svg', 'mf-dim']
            .forEach((id) => document.getElementById(id)?.remove());
        document.querySelectorAll('.mf-fab, .mfy-ball, .mfy-btn-bar, .mfy-btns, .mf-cp-dock').forEach((n) => n.remove());
        try { WBD_BODY_CLASSES.forEach((c) => document.body.classList.remove(c)); } catch { /* 忽略 */ }
    }
    // 恢复出厂设置：只做「打标记 + 立刻重载」两件事，全部同步执行，绝不 await，
    // 因此不可能卡死。下次加载时上面 OFF_KEY 分支会直接跳过所有 UI 注入，界面即酒馆原版。
    function factoryReset() {
        const ok = window.confirm('恢复出厂设置：willbedark 工作台会立即停用，界面回到酒馆原版（角色卡、聊天记录、世界书都不会动）。之后想再用，到「扩展程序」里重新勾选即可。继续？');
        if (!ok) return;
        try { stripOwnDom(); } catch { /* 忽略 */ }
        try { disableOwnStyles(); } catch { /* 忽略 */ }
        try {
            const kill = [];
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && /^(mufy|mf[-_]|willbedark)/i.test(k)) kill.push(k);
            }
            kill.forEach(k => localStorage.removeItem(k));
            try { sessionStorage.clear(); } catch { /* 忽略 */ }
            // 全关配置 + 停用标记
            localStorage.setItem(LS_KEY, JSON.stringify({
                skin: false, layout: false, side: false, msgActions: false, tempBubble: false,
                applyToChat: false, scopeCss: false, autoOpen: false, open: false,
                mode: 'chat', theme: 'dark', userCss: '', scope: {},
            }));
            localStorage.setItem('wbd_off', '1');
            // 构建标记一起写掉，否则下次加载的构建守卫会把刚才这份「全关」状态删掉
            localStorage.setItem('wbd_build', BUILD_TAG);
        } catch { /* 存储不可用时也照样重载 */ }
        // 回到干净地址（不带任何查询参数），避免上次的参数一直挂在地址栏上
        window.location.replace(location.origin + location.pathname);
    }
    function buildSettings() {
        if (document.getElementById('mufy-settings-block')) return;
        const host = document.getElementById('extensions_settings2')
            || document.getElementById('extensions_settings');
        if (!host) return;

        const block = document.createElement('div');
        block.id = 'mufy-settings-block';
        block.className = 'inline-drawer';
        block.innerHTML = `
<div class="inline-drawer-toggle inline-drawer-header">
  <b>willbedark 工作台</b>
  <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
</div>
<div class="inline-drawer-content">
  <label class="checkbox_label">
    <input type="checkbox" data-mufy-flag="uiPack">
    <span>勾选开启 willbedark 版本UI</span>
  </label>
  <label class="checkbox_label">
    <input type="checkbox" data-mufy-flag="skin">
    <span>willbedark 皮肤（近黑底 + 紫色高亮）</span>
  </label>
  <div class="flex-container" style="gap:6px;flex-wrap:wrap;margin:8px 0;">
    <div class="menu_button menu_button_icon" data-mufy-act="open" style="width:auto;">
      <i class="fa-solid fa-up-right-and-down-left-from-center"></i>
      <span>打开实时预览面板</span>
    </div>
    <div class="menu_button menu_button_icon mf-factory-reset" data-mufy-act="reset" style="width:auto;">
      <i class="fa-solid fa-rotate-left"></i>
      <span>恢复出厂设置</span>
    </div>
  </div>
  <small>「恢复出厂设置」= 一键停用工作台：清掉它存在浏览器里的全部设置，刷新后界面回到酒馆原版（角色卡、聊天记录、世界书都不动）。想再用，回来随随便勾一个开关并刷新即可。</small>
  <div class="flex-container" style="gap:6px;flex-wrap:wrap;margin:10px 0 4px;">
    <div class="menu_button menu_button_icon" data-mufy-act="export" style="width:auto;">
      <i class="fa-solid fa-file-export"></i>
      <span>导出当前本地数据</span>
    </div>
    <div class="menu_button menu_button_icon" data-mufy-act="import" style="width:auto;">
      <i class="fa-solid fa-file-import"></i>
      <span>导入合并至本地数据</span>
    </div>
    <input type="file" accept=".zip" id="mufy-sync-file" style="display:none;">
  </div>
  <small id="mufy-sync-status" style="display:block;opacity:.8;margin:2px 0 4px;min-height:1.2em;"></small>
  <small>导出范围：角色卡（含 HTML开场、窗口美化、开场白）、聊天记录、世界书、背景图。导入只新增、绝不覆盖：本地已有的同名角色保留本地那份，同名聊天/世界书/背景自动加「(同步 时间)」后缀并存。</small>
  <small>面板右下角有紫色 M 浮钮。在角色卡编辑框里写 HTML / &lt;style&gt;，预览会立刻跟着变，不用保存。</small>
  <small id="mufy-diag" style="opacity:.65;display:block;margin-top:6px;"></small>
</div>`;
        host.appendChild(block);

        // 自己处理折叠，避免和酒馆别的处理器重复触发
        const header = block.querySelector('.inline-drawer-toggle');
        const content = block.querySelector('.inline-drawer-content');
        const icon = block.querySelector('.inline-drawer-icon');
        content.style.display = 'none';
        header.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = content.style.display !== 'none';
            content.style.display = isOpen ? 'none' : 'block';
            icon.classList.toggle('down', isOpen);
            icon.classList.toggle('up', !isOpen);
            icon.classList.toggle('fa-circle-chevron-down', isOpen);
            icon.classList.toggle('fa-circle-chevron-up', !isOpen);
        });

        block.addEventListener('change', (e) => {
            const cb = e.target.closest('[data-mufy-flag]');
            if (!cb) return;
            // 出厂停用状态：只要动手勾一下，就解除停用并重载，让整套 UI 重新挂载
            if (localStorage.getItem('wbd_off') === '1') {
                if (!cb.checked) { cb.checked = false; return; }   // 已经关着了，取消勾选不做事
                localStorage.removeItem('wbd_off');
                // 复苏＝回到出厂默认的那套开关（不是只打开 UI 包，否则 side/scopeCss 会停在出厂值）
                UI_PACK_FLAGS.forEach(f => { state[f] = true; });
                state.skin = true;
                state.side = true;
                state.scopeCss = true;
                state.showExamples = true;
                state.applyToChat = false;
                state.tempBubble = true;
                state.theme = 'dark';
                state.userCss = '';
                // 出场态是冷启动：别把上次的「面板开着 / 停在某个页」带回来，那会像卡死
                state.open = false;
                state.autoOpen = false;
                state.mode = 'chat';
                save();
                try { sessionStorage.setItem('wbd_fresh', '1'); } catch { /* 忽略 */ }
                window.location.reload();
                return;
            }
            const flag = cb.dataset.mufyFlag;
            if (flag === 'uiPack') {
                // 一个总开关：版式 / 消息小球 / 临时气泡 / 卡片 CSS 一起开关
                UI_PACK_FLAGS.forEach(f => { state[f] = cb.checked; });
                save();
                syncLayout();
                syncMsgActions();
                syncChatCss();
                syncPanelFlags();
                return;
            }
            state[flag] = cb.checked;
            save();
            if (flag === 'skin') syncSkin();
            if (flag === 'layout') syncLayout();
            if (flag === 'msgActions') syncMsgActions();
            if (flag === 'applyToChat') syncChatCss();
            syncPanelFlags();
        });

        block.addEventListener('click', (e) => {
            const act = e.target.closest('[data-mufy-act]');
            if (!act) return;
            if (act.dataset.mufyAct === 'open') openPanel();
            if (act.dataset.mufyAct === 'reset') factoryReset();
            if (act.dataset.mufyAct === 'export') runSyncExport();
            if (act.dataset.mufyAct === 'import') {
                const input = block.querySelector('#mufy-sync-file');
                if (input) input.click();
            }
        });

        const syncFile = block.querySelector('#mufy-sync-file');
        if (syncFile) {
            syncFile.addEventListener('change', () => {
                const f = syncFile.files && syncFile.files[0];
                syncFile.value = '';
                if (f) runSyncImport(f);
            });
        }

        syncSettingsUi();
    }

    /* ---------- willbedark 版式：左侧图标栏 + 右侧角色资料栏 ---------- */

    const RAIL_ID = 'mufy-rail';
    const PROFILE_ID = 'mufy-profile';
    const SIDE_TOGGLE_ID = 'mufy-side-toggle';
    const MOBILE_ID = 'mufy-mtop';
    const NAV_ID = 'mufy-bnav';
    const RAIL_ORDER = [
        'rightNavHolder',
        'extensions-settings-button',
        'WI-SP-button',
        'ai-config-button',
        'sys-settings-button',
        'advanced-formatting-button',
        'backgrounds-button',
        'persona-management-button',
        'user-settings-button',
    ];

    function stDrawers() {
        const holder = document.getElementById('top-settings-holder');
        return holder ? Array.from(holder.querySelectorAll('.drawer')) : [];
    }

    function iconClasses(drawer) {
        const icon = drawer.querySelector('.drawer-toggle .drawer-icon');
        if (!icon) return 'fa-solid fa-circle';
        const cls = Array.from(icon.classList).filter(c => /^fa-/.test(c) && c !== 'fa-fw');
        return cls.join(' ') || 'fa-solid fa-circle';
    }

    function buildRail() {
        if (document.getElementById(RAIL_ID)) return;
        const rail = document.createElement('nav');
        rail.id = RAIL_ID;

        const logo = document.createElement('div');
        logo.className = 'mf-rail-logo';
        logo.textContent = 'M';
        logo.title = 'willbedark 工作台（打开实时预览）';
        logo.addEventListener('click', togglePanel);
        rail.appendChild(logo);

        const items = document.createElement('div');
        items.className = 'mf-rail-items';
        rail.appendChild(items);
        document.body.appendChild(rail);
        fillRail();
    }

    function fillRail() {
        const items = document.querySelector('#' + RAIL_ID + ' .mf-rail-items');
        if (!items) return;
        const drawers = stDrawers();
        const order = RAIL_ORDER.concat(drawers.map(d => d.id).filter(id => !RAIL_ORDER.includes(id)));

        for (const id of order) {
            const drawer = drawers.find(d => d.id === id);
            if (!drawer || items.querySelector('[data-drawer="' + id + '"]')) continue;
            const btn = document.createElement('div');
            btn.className = 'mf-rail-btn';
            btn.dataset.drawer = id;
            const icon = drawer.querySelector('.drawer-toggle .drawer-icon');
            btn.title = (icon && (icon.title || icon.dataset.i18n)) || id;
            btn.innerHTML = '<i class="' + iconClasses(drawer) + '"></i>';
            btn.addEventListener('click', () => {
                drawer.querySelector('.drawer-toggle')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                setTimeout(syncRailActive, 80);
            });
            items.appendChild(btn);
        }

        const bottom = items.querySelector('[data-drawer="user-settings-button"]');
        if (bottom) {
            bottom.classList.add('mf-rail-bottom');
            items.appendChild(bottom);
        }
        syncRailActive();
    }

    function syncRailActive() {
        const rail = document.getElementById(RAIL_ID);
        if (!rail) return;
        const drawers = stDrawers();
        rail.querySelectorAll('.mf-rail-btn').forEach(btn => {
            const drawer = drawers.find(d => d.id === btn.dataset.drawer);
            const content = drawer && drawer.querySelector('.drawer-content');
            btn.classList.toggle('mf-rail-active', !!(content && content.classList.contains('openDrawer')));
        });
    }

    function plain(text) {
        return String(text == null ? '' : text)
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(p|div|h\d|li)>/gi, '\n')
            .replace(/<[^>]*>/g, '')
            .replace(/&nbsp;/gi, ' ')
            .replace(/&amp;/gi, '&')
            .replace(/[ \t]+\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
    }

    function buildProfile() {
        if (document.getElementById(PROFILE_ID)) return;
        const el = document.createElement('aside');
        el.id = PROFILE_ID;
        el.innerHTML = '<div class="mf-pf-top"><div class="mf-pf-hide" data-pf-act="hide" title="收起资料栏">✕</div></div>'
            + '<div class="mf-pf-cover"></div><div class="mf-pf-body"></div>';
        el.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pf-act]');
            if (!btn) return;
            if (btn.dataset.pfAct === 'edit') openCharEditor();
            if (btn.dataset.pfAct === 'preview') openPanel();
            if (btn.dataset.pfAct === 'hide') {
                state.side = false; save(); syncLayout();
            }
        });
        document.body.appendChild(el);

        if (!document.getElementById(SIDE_TOGGLE_ID)) {
            const t = document.createElement('div');
            t.id = SIDE_TOGGLE_ID;
            t.title = '展开角色资料栏';
            t.textContent = '▤';
            t.addEventListener('click', () => {
                state.side = true; save(); syncLayout();
            });
            document.body.appendChild(t);
        }

        refreshProfile();
    }

    function refreshProfile() {
        const el = document.getElementById(PROFILE_ID);
        if (!el) return;
        const c = ctx();
        const ch = c && c.characters ? c.characters[c.characterId] : null;
        const name = (ch && ch.name) || c?.name2 || '未选择角色';
        const user = c?.name1 || 'User';
        const desc = subst(plain((ch && (ch.description || ch.personality)) || ''), name, user);
        const tags = Array.isArray(ch?.tags) ? ch.tags.filter(Boolean).slice(0, 8) : [];
        const creator = ch?.creator || '';
        const avatar = ch && ch.avatar
            ? (typeof c.getThumbnailUrl === 'function'
                ? c.getThumbnailUrl('avatar', ch.avatar)
                : '/characters/' + encodeURIComponent(ch.avatar))
            : '';
        const msgs = Array.isArray(c?.chat) ? c.chat.length : 0;

        // 内容没变就别整块重建（每 2.5 秒重建一次 innerHTML 会一直刷 DOM、反复加载头像）
        const sig = [name, creator, msgs, avatar, tags.join(','), (desc || '').length, !!state.layout].join('|');
        if (el.dataset.mfySig === sig) return;
        el.dataset.mfySig = sig;

        if (state.layout && avatar) {
            document.body.style.setProperty('--mfy-char-bg', `url("${avatar}")`);
        } else {
            document.body.style.removeProperty('--mfy-char-bg');
        }

        const cover = el.querySelector('.mf-pf-cover');
        cover.style.backgroundImage = avatar ? `url("${avatar}")` : 'none';
        cover.classList.toggle('mf-pf-noimg', !avatar);
        cover.innerHTML = `<div class="mf-pf-fade"></div><div class="mf-pf-avatar">${
            avatar
                ? `<img src="${esc(avatar)}" alt="" onerror="this.remove()">`
                : esc(String(name).slice(0, 1))
        }</div>`;

        const body = el.querySelector('.mf-pf-body');
        body.innerHTML = `
<div class="mf-pf-name">${esc(name)}</div>
<div class="mf-pf-sub">${creator ? '@' + esc(creator) : '&nbsp;'}${msgs ? ' · ' + msgs + ' 条消息' : ''}</div>
${tags.length ? `<div class="mf-pf-tags">${tags.map(t => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
<div class="mf-pf-sec"><h4>角色设定</h4><div class="mf-pf-desc">${desc ? esc(desc) : '<i>还没写角色描述</i>'}</div></div>
<div class="mf-pf-acts">
  <div class="mf-pf-btn" data-pf-act="edit">编辑角色卡</div>
  <div class="mf-pf-btn ghost" data-pf-act="preview">实时预览</div>
</div>`;
    }

    function openCharEditor() {
        const holder = document.getElementById('rightNavHolder');
        const content = holder && holder.querySelector('.drawer-content');
        if (holder && content && !content.classList.contains('openDrawer')) {
            holder.querySelector('.drawer-toggle')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
        setTimeout(() => {
            document.getElementById('rm_button_selected_ch')
                ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }, 300);
    }

    /* ---------- 手机端：mufy 手机版样式 ---------- */
    function isMobile() {
        return window.matchMedia('(max-width: 768px)').matches;
    }

    function charMeta() {
        const c = ctx();
        const ch = c && c.characters ? c.characters[c.characterId] : null;
        const name = (ch && ch.name) || '未选择角色';
        const tags = Array.isArray(ch && ch.tags) ? ch.tags.filter(Boolean).slice(0, 3) : [];
        const avatar = ch && ch.avatar
            ? (typeof c.getThumbnailUrl === 'function'
                ? c.getThumbnailUrl('avatar', ch.avatar)
                : '/characters/' + encodeURIComponent(ch.avatar))
            : '';
        return { name, tags, avatar };
    }

    // 直接改 class 开关抽屉，绕开酒馆「点外面就自动关抽屉」的全局逻辑
    function setDrawerOpen(d, open) {
        const c = d.querySelector('.drawer-content');
        if (!c) return;
        c.classList.toggle('openDrawer', open);
        c.classList.toggle('closedDrawer', !open);
        c.classList.toggle('pinnedOpen', open);
        const icon = d.querySelector('.drawer-icon');
        if (icon) {
            icon.classList.toggle('openIcon', open);
            icon.classList.toggle('closedIcon', !open);
        }
    }

    function closeMobileDrawers() {
        stDrawers().forEach(x => {
            const c = x.querySelector('.drawer-content');
            if (c && c.classList.contains('openDrawer')) setDrawerOpen(x, false);
        });
    }

    function openDrawerById(id, force) {
        if (id === 'WI-SP-button') wiUserTouched = true;
        const d = stDrawers().find(x => x.id === id);
        if (!d) return;
        const content = d.querySelector('.drawer-content');
        if (!content) return;
        // 同一个按钮再点一次就收起（force 时强制打开，用于“切换页面”语义）
        if (!force && content.classList.contains('openDrawer')) {
            setDrawerOpen(d, false);
            return;
        }
        stDrawers().forEach(x => {
            const c = x.querySelector('.drawer-content');
            if (c && c !== content && c.classList.contains('openDrawer')) setDrawerOpen(x, false);
        });
        setDrawerOpen(d, true);
    }

    // 右上角两个浮层（消息功能 / 聊天背景）搬出顶栏、钉到 body 上，做成真正的浮窗：
    // 以前它们挂在 #mufy-mtop 里，打开只能把顶栏撑成两行，整条角色导航栏会往上飘一下
    function ensureTopPanels() {
        const bar = document.getElementById(MOBILE_ID);
        ['mufy-msgpanel', 'mufy-bgpanel'].forEach((id) => {
            const p = document.getElementById(id);
            if (!p) return;
            if (p.parentElement !== document.body) document.body.appendChild(p);
            if (p.dataset.wbdBound === '1') return;
            p.dataset.wbdBound = '1';
            p.addEventListener('click', (e) => {
                e.stopPropagation();
                const mm = e.target.closest('[data-mm]');
                if (!mm) return;
                toggleMsgPanel(false);
                if (mm.dataset.mm === 'new') fireClick('#option_start_new_chat');
                else if (mm.dataset.mm === 'files') fireClick('#option_select_chat');
            });
            p.addEventListener('input', (e) => {
                const r = e.target.closest('[data-bgp]');
                if (!r) return;
                setChatBgPref(r.dataset.bgp, r.value);
            });
        });
        if (bar) bar.classList.remove('mf-dd-open');
    }

    function buildMobileBar() {
        let el = document.getElementById(MOBILE_ID);
        if (!el) {
            el = document.createElement('div');
            el.id = MOBILE_ID;
            el.innerHTML = '<div class="mf-mt-back" title="角色列表">‹</div>'
                + '<div class="mf-mt-id"><div class="mf-mt-ava"></div>'
                + '<div class="mf-mt-txt"><div class="mf-mt-name"></div><div class="mf-mt-tags"></div></div></div>'
                + '<div class="mf-mt-acts"><div class="mf-mt-btn" data-mt="panel" title="实时预览">W</div>'
                + '<div class="mf-mt-btn" data-mt="immersive" title="沉浸模式">'
                + '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"></path><circle cx="12" cy="12" r="3"></circle></svg>'
                + '</div>'
                + '<div class="mf-mt-btn" data-mt="bg" title="聊天背景">'
                + '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 3v1"></path><path d="M12 20v1"></path><path d="M3 12h1"></path><path d="M20 12h1"></path><path d="m18.364 5.636-.707.707"></path><path d="m6.343 17.657-.707.707"></path><path d="m5.636 5.636.707.707"></path><path d="m17.657 17.657.707.707"></path></svg>'
                + '</div>'
                + '<div class="mf-mt-btn" data-mt="msg" title="消息功能">'
                + '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path><path d="M13 8H7"></path><path d="M17 12H7"></path></svg>'
                + '</div></div>'
                + '<div id="mufy-msgpanel">'
                + '<div class="mf-mm-item" data-mm="new">'
                + '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path><path d="M12 7v6"></path><path d="M9 10h6"></path></svg>'
                + '<span>开始新聊天</span></div>'
                + '<div class="mf-mm-item" data-mm="files">'
                + '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 3v5h5"></path><path d="M12 7v5l4 2"></path></svg>'
                + '<span>管理聊天文件</span></div>'
                + '</div>'
                + '<div id="mufy-bgpanel">'
                + '<div class="mf-bgp-row">'
                + '<div class="mf-bgp-head"><span>清晰度</span><span data-bgp-val="clarity">0%</span></div>'
                + '<input type="range" min="0" max="100" step="1" value="0" data-bgp="clarity" aria-label="清晰度">'
                + '</div>'
                + '<div class="mf-bgp-row">'
                + '<div class="mf-bgp-head"><span>整屏亮度</span><span data-bgp-val="bright">100%</span></div>'
                + '<input type="range" min="0" max="100" step="1" value="100" data-bgp="bright" aria-label="整屏亮度">'
                + '</div>'
                + '<div class="mf-bgp-row">'
                + '<div class="mf-bgp-head"><span>背景亮度</span><span data-bgp-val="imgBright">100%</span></div>'
                + '<input type="range" min="0" max="100" step="1" value="100" data-bgp="imgBright" aria-label="背景亮度">'
                + '</div>'
                + '</div>';
            el.addEventListener('click', (e) => {
                // 阻止冒泡到 document：否则酒馆的全局点击会把刚打开的抽屉立刻关掉
                e.stopPropagation();
                const mm = e.target.closest('[data-mm]');
                if (mm) {
                    toggleMsgPanel(false);
                    if (mm.dataset.mm === 'new') fireClick('#option_start_new_chat');
                    else if (mm.dataset.mm === 'files') fireClick('#option_select_chat');
                    return;
                }
                const act = e.target.closest('[data-mt]');
                if (act) {
                    if (act.dataset.mt === 'panel') togglePanel();
                    if (act.dataset.mt === 'msg') { toggleMsgPanel(); toggleBgPanel(false); }
                    if (act.dataset.mt === 'bg') toggleBgPanel();
                    if (act.dataset.mt === 'immersive') toggleImmersive();
                    return;
                }
                // 左上角返回：从聊天页回「消息列表」（不是角色卡详情）
                if (e.target.closest('.mf-mt-back')) {
                    hideTopBarBriefly();
                    pageCurtain(200);
                    openChatsPage();
                    return;
                }
                if (e.target.closest('.mf-mt-id')) {
                    openDrawerById('rightNavHolder');
                }
            });
            el.addEventListener('input', (e) => {
                const r = e.target.closest('[data-bgp]');
                if (!r) return;
                setChatBgPref(r.dataset.bgp, r.value);
            });
            document.body.appendChild(el);
        }
        ensureTopPanels();
        if (el.dataset.mmBound !== '1') {
            el.dataset.mmBound = '1';
            document.addEventListener('pointerdown', (e) => {
                const t = e.target;
                if (!t || typeof t.closest !== 'function') return;
                if (t.closest('#mufy-msgpanel') || t.closest('[data-mt="msg"]')) return;
                toggleMsgPanel(false);
                if (t.closest('#mufy-bgpanel') || t.closest('[data-mt="bg"]')) return;
                toggleBgPanel(false);
            }, true);
        }
        refreshMobileBar();
        syncImmersiveBtn();
    }

    // 右上角「消息功能」下拉面板：开始新聊天 / 管理聊天文件
    function toggleMsgPanel(force) {
        const p = document.getElementById('mufy-msgpanel');
        if (!p) return;
        const on = force === undefined ? !p.classList.contains('on') : !!force;
        p.classList.toggle('on', on);
        if (on) toggleBgPanel(false);
        syncTopDrop();
    }

    // 浮层已经搬出顶栏，顶栏不再变高；这里只保证旧状态类不残留
    function syncTopDrop() {
        const bar = document.getElementById(MOBILE_ID);
        if (bar) bar.classList.remove('mf-dd-open');
        ensureTopPanels();
    }

    function refreshMobileBar() {
        const el = document.getElementById(MOBILE_ID);
        if (!el) return;
        const m = charMeta();
        const sig = [m.name, m.avatar, m.tags.join(',')].join('|');
        if (el.dataset.mfySig === sig) return;
        el.dataset.mfySig = sig;
        const ava = el.querySelector('.mf-mt-ava');
        ava.innerHTML = m.avatar
            ? `<img src="${esc(m.avatar)}" alt="" onerror="this.remove()">`
            : esc(m.name.slice(0, 1));
        el.querySelector('.mf-mt-name').textContent = m.name;
        el.querySelector('.mf-mt-tags').textContent = m.tags.join(' · ') || '酒馆对话';
    }

    const NAV_ICONS = {
        home: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"></path><circle cx="12" cy="12" r="10"></circle></svg>',
        chats: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"></path><path d="M8 12h.01"></path><path d="M12 12h.01"></path><path d="M16 12h.01"></path></svg>',
        create: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><path d="M8 12h8"></path><path d="M12 8v8"></path></svg>',
        ext: '<i class="fa-solid fa-cubes mf-bn-fa"></i>',
        me: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20a6 6 0 0 0-12 0"></path><circle cx="12" cy="10" r="4"></circle><circle cx="12" cy="12" r="10"></circle></svg>',
    };

    function setNavActive(key) {
        const nav = document.getElementById(NAV_ID);
        if (nav) {
            nav.querySelectorAll('.mf-bn-item').forEach(i => i.classList.toggle('on', i.dataset.bn === key));
        }
        document.body.classList.remove('mufy-tab-home', 'mufy-tab-chats', 'mufy-tab-create', 'mufy-tab-ext', 'mufy-tab-me');
        document.body.classList.add('mufy-tab-' + key);
    }

    function fireClick(sel, delay = 0) {
        const run = () => {
            const el = document.querySelector(sel);
            if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        };
        if (delay) setTimeout(run, delay); else run();
    }

    let ctTab = 'chars';

    function ctabsEls() {
        return Array.from(document.querySelectorAll('.mufy-ctabs'));
    }

    function syncCtabs() {
        ctabsEls().forEach(bar => {
            bar.querySelectorAll('.mf-ct').forEach(x => x.classList.toggle('on', x.dataset.ct === ctTab));
        });
    }

    // 「角色 / 世界书」两栏：分别常驻在角色页面和世界书页面顶部
    function ensureCharsTabs() {
        const targets = [
            document.querySelector('#right-nav-panel'),
            document.getElementById('WorldInfo'),
        ];
        targets.forEach(host => {
            if (!host || host.querySelector('.mufy-ctabs')) return;
            const bar = document.createElement('div');
            bar.className = 'mufy-ctabs';
            bar.innerHTML = '<div class="mf-ct on" data-ct="chars">角色</div><div class="mf-ct" data-ct="wi">世界书</div>';
            bar.addEventListener('click', (e) => {
                const t = e.target.closest('[data-ct]');
                if (!t) return;
                e.stopPropagation();
                ctTab = t.dataset.ct;
                syncCtabs();
                if (ctTab === 'chars') {
                    openDrawerById('rightNavHolder', true);
                    fireClick('#rm_button_characters', 20);
                    enterCreateTransition();
                    fireClick('#rm_button_create', 70);
                } else {
                    openDrawerById('WI-SP-button', true);
                }
            });
            host.prepend(bar);
        });
        syncCtabs();
    }

    // ---------- 消息页：列出全部聊天存档（mufy 第二个 tab） ----------
    const CHATS_ID = 'mufy-chats';

    function stCtx() {
        try { return window.SillyTavern?.getContext?.() || null; } catch { return null; }
    }

    // 世界书保存会走 ST 的 createOrEditCharacter；它在聊天「没用过」时会把开场白重新渲染一遍，
    // 界面就被切到聊天窗口（也就是你看到的自动跳转）。先把手上的 chat_metadata 标记成 tainted，
    // ST 的这段分支就会直接跳过，只保存角色卡，不动聊天界面。
    let worldGuardBound = false;
    function guardWorldSave() {
        if (worldGuardBound) return;
        worldGuardBound = true;
        const mark = () => {
            try {
                const c = stCtx();
                if (c && c.chatMetadata) c.chatMetadata.tainted = true;
            } catch { /* ignore */ }
        };
        const hit = (t) => !!(t && typeof t.closest === 'function' && (
            t.closest('#WorldInfo') || t.closest('#world_popup') ||
            t.closest('.character_world') || t.closest('#character_world') ||
            t.closest('#set_character_world') || t.closest('#world_info')));
        document.addEventListener('click', (e) => { if (hit(e.target)) mark(); }, true);
        document.addEventListener('change', (e) => { if (hit(e.target)) mark(); }, true);
    }

    function chatAvatarUrl(avatar) {        return '/thumbnail?type=avatar&file=' + encodeURIComponent(avatar || '');
    }

    function escText(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // 聊天列表缓存：来回切页不必每次都等接口，20 秒内直接用上一份
    let chatsCache = null;
    let chatsCacheAt = 0;

    async function fetchAllChats(force) {
        if (!force && chatsCache && Date.now() - chatsCacheAt < 20000) return chatsCache;
        const ctx = stCtx();
        if (!ctx) return [];
        try {
            const res = await fetch('/api/chats/recent', {
                method: 'POST',
                headers: ctx.getRequestHeaders(),
                body: JSON.stringify({ max: 1000, pinned: {} }),
                cache: 'no-cache',
            });
            if (!res.ok) return chatsCache || [];
            const data = await res.json();
            const arr = Array.isArray(data) ? data : [];
            chatsCache = arr;
            chatsCacheAt = Date.now();
            return arr;
        } catch (e) {
            console.warn('[willbedark 工作台] 读取聊天列表失败', e);
            return chatsCache || [];
        }
    }

    // 存档名在 /api/chats/recent 里是「带 .jsonl 的 file_name」，而酒馆内部
    // （characters[].chat、openCharacterChat）只认「不带后缀的 file_id」。
    // 带后缀喂进去，服务端会再拼一次 .jsonl，读不到旧档；ST 发现聊天是空的
    // 就把开场白写进新文件，于是「点进旧聊天 → 退出来多一条新聊天」。
    function normChatFile(name) {
        return String(name == null ? '' : name).trim().replace(/(?:\.jsonl)+$/i, '');
    }

    // 打开前先确认存档真的在，缺失就中止：宁可点不动，也不能让酒馆悄悄新建一条
    async function chatFileExists(avatar, file) {
        try {
            const ctx = stCtx();
            if (!ctx || !avatar || !file) return false;
            const res = await fetch('/api/chats/get', {
                method: 'POST',
                headers: ctx.getRequestHeaders(),
                body: JSON.stringify({ ch_name: '', file_name: file, avatar_url: avatar }),
                cache: 'no-cache',
            });
            if (!res.ok) return true;
            const data = await res.json();
            return Array.isArray(data) && data.length > 0;
        } catch { return true; }
    }

    function buildChatsPage() {
        let page = document.getElementById(CHATS_ID);
        if (page) return page;
        page = document.createElement('div');
        page.id = CHATS_ID;
        page.innerHTML = '<div class="mf-chats-head"><span>最近会话</span><small class="mf-chats-count"></small></div>'
            + '<div class="mf-chats-list"></div>';
        page.addEventListener('click', (e) => {
            e.stopPropagation();
            const it = e.target.closest('.mf-chat-item');
            if (!it) return;
            const ctx = stCtx();
            if (!ctx) return;
            const file = normChatFile(it.dataset.file);
            const group = it.dataset.group;
            const avatar = it.dataset.avatar || '';
            // 先把角色图铺到背景层，再接后面的异步流程，避免进聊天时先闪酒馆背景
            if (avatar && !group) previewChatBg(avatar);
            closeChatsPage();
            closeMobileDrawers();
            try {
                if (group) {
                    if (ctx.openGroupChat) ctx.openGroupChat(group, file);
                } else {
                    const idx = (ctx.characters || []).findIndex(x => x.avatar === avatar);
                    if (idx >= 0 && file) {
                        // 按酒馆欢迎页「最近聊天」的同款顺序来，避免多建一条空存档：
                        // 1) 先 unshallow，把角色卡数据拉全（否则 character.chat 会被服务端值覆盖成空）
                        // 2) 再把目标存档名写进角色身上（必须是不带 .jsonl 的 file_id）
                        // 3) 选中角色（此时 getChat 读到的就是目标存档，不会触发新建）
                        // 4) 最后确认当前存档就是目标，不一致才补一次 openCharacterChat
                        (async () => {
                            try {
                                if (!await chatFileExists(avatar, file)) {
                                    console.warn('[willbedark 工作台] 存档文件不存在，已取消打开：' + file);
                                    return;
                                }
                                if (ctx.unshallowCharacter) await ctx.unshallowCharacter(idx);
                                const c = (ctx.characters || [])[idx];
                                if (c) c.chat = file;
                                if (ctx.selectCharacterById) await ctx.selectCharacterById(idx, { switchMenu: false });
                                const cur = ctx.getCurrentChatId ? ctx.getCurrentChatId() : null;
                                if (cur !== file && ctx.openCharacterChat) await ctx.openCharacterChat(file);
                            } catch (err2) {
                                console.warn('[willbedark 工作台] 打开聊天失败', err2);
                            }
                            setTimeout(syncBnav, 200);
                        })();
                    } else if (file && ctx.openCharacterChat) {
                        try { ctx.openCharacterChat(file); } catch (err2) { console.warn(err2); }
                    }
                }
            } catch (err) {
                console.warn('[willbedark 工作台] 打开聊天失败', err);
            }
            setTimeout(syncBnav, 400);
        });
        document.body.appendChild(page);
        return page;
    }

    // 首屏最多画 80 条：存档几百条时一次性建几百个节点，手机上就是那一下白屏卡顿
    const CHATS_MAX = 80;
    function drawChatsPage(chats) {
        const page = document.getElementById(CHATS_ID);
        if (!page) return;
        const list = page.querySelector('.mf-chats-list');
        const count = page.querySelector('.mf-chats-count');
        if (!list) return;
        if (!chats.length) {
            if (list.dataset.sig === 'empty') return;
            list.dataset.sig = 'empty';
            list.innerHTML = '<div class="mf-chats-empty">还没有聊天存档</div>';
            if (count) count.textContent = '';
            return;
        }
        const ctx = stCtx();
        const chars = (ctx && ctx.characters) || [];
        const groups = (ctx && ctx.groups) || [];
        const shown = chats.slice(0, CHATS_MAX);
        const sig = shown.map(c => (c.file_id || c.file_name || '') + ':' + (c.mes || 0)).join('|') + '#' + chats.length;
        if (list.dataset.sig === sig) return;
        list.dataset.sig = sig;
        if (count) count.textContent = chats.length + ' 个';
        list.innerHTML = shown.map(c => {
            const ch = chars.find(x => x.avatar === c.avatar);
            const gp = groups.find(x => String(x.id) === String(c.group));
            const name = (ch && ch.name) || (gp && gp.name) || '未知角色';
            const rawName = normChatFile(c.file_id || c.file_name || '');
            let fileName = rawName;
            if (name && rawName.startsWith(name + ' - ')) fileName = rawName.slice(name.length + 3);
            const m = fileName.match(/(\d{4})-(\d{2})-(\d{2})@(\d{2})h(\d{2})m/);
            if (m) fileName = m[2] + '-' + m[3] + ' ' + m[4] + ':' + m[5];
            const date = c.last_mes
                ? new Date(c.last_mes).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
                : '';
            const ava = c.avatar
                ? '<img src="' + chatAvatarUrl(c.avatar) + '" alt="" onerror="this.remove()">'
                : escText(name.slice(0, 1));
            const count = Number(c.mes);
            const preview = Number.isFinite(count) && count >= 0 ? count + ' 条消息' : '';
            const chatId = normChatFile(c.file_id || c.file_name || '');
            return '<div class="mf-chat-item" data-file="' + escText(chatId) + '" data-group="' + escText(c.group || '') + '" data-avatar="' + escText(c.avatar || '') + '">'
                + '<div class="mf-chat-ava">' + ava + '</div>'
                + '<div class="mf-chat-body"><div class="mf-chat-top"><strong>' + escText(name) + '</strong><small>' + date + '</small></div>'
                + '<div class="mf-chat-name">' + escText(fileName) + '</div>'
                + '<div class="mf-chat-preview">' + preview + '</div></div>'
                + '</div>';
        }).join('');
        if (chats.length > shown.length) {
            list.insertAdjacentHTML('beforeend',
                '<div class="mf-chats-more">只显示最近 ' + shown.length + ' 条，共 ' + chats.length + ' 条</div>');
        }
    }

    // 先用缓存立刻画（有缓存就是 0 等待），再后台刷一遍最新的
    async function renderChatsPage() {
        const page = buildChatsPage();
        const list = page.querySelector('.mf-chats-list');
        if (chatsCache && chatsCache.length) drawChatsPage(chatsCache);
        else if (list && !list.dataset.sig) list.innerHTML = '<div class="mf-chats-empty">读取中…</div>';
        const chats = await fetchAllChats();
        drawChatsPage(chats);
    }

    function openChatsPage() {
        toggleMsgPanel(false);
        const page = buildChatsPage();
        page.classList.add('on');
        document.body.classList.add('mufy-chats-open');
        // 每次进来都重新问一次服务器：新建/删除过的会话要立刻看得见
        chatsCacheAt = 0;
        void renderChatsPage();
    }

    function closeChatsPage() {
        const page = document.getElementById(CHATS_ID);
        if (page) page.classList.remove('on');
        document.body.classList.remove('mufy-chats-open');
    }

    // 离开聊天页/离开编辑页那一瞬间会「闪一下旧界面」：先临时把旧界面的层盖掉，
    // 等新页面画好（约 0.9 秒）再放开，避免看到角色导航栏、角色列表闪一下
    let mtopVeilTo = null;
    let rightVeilTo = null;
    let curtainTo = null;
    // 整屏帘子：切页时先盖住旧界面（同色底，看起来像淡入），新页面画好在帘子后面完成
    function pageCurtain(ms) {
        let c = document.getElementById('mf-switch-veil');
        if (!c) {
            c = document.createElement('div');
            c.id = 'mf-switch-veil';
            document.body.appendChild(c);
        }
        c.style.transition = 'none';
        c.style.opacity = '1';
        c.style.display = 'block';
        void c.offsetWidth;
        if (curtainTo) clearTimeout(curtainTo);
        curtainTo = setTimeout(() => {
            curtainTo = null;
            c.style.transition = 'opacity .18s linear';
            c.style.opacity = '0';
            setTimeout(() => {
                if (c.style.opacity === '0') c.style.display = 'none';
            }, 220);
        }, Math.max(60, ms || 220));
    }
    function hideTopBarBriefly(ms) {
        document.body.classList.add('mf-no-mtop');
        if (mtopVeilTo) clearTimeout(mtopVeilTo);
        mtopVeilTo = setTimeout(() => {
            mtopVeilTo = null;
            document.body.classList.remove('mf-no-mtop');
        }, ms || 900);
    }
    function veilCharsPanel(ms) {
        document.body.classList.add('mf-veil-right');
        if (rightVeilTo) clearTimeout(rightVeilTo);
        rightVeilTo = setTimeout(() => {
            rightVeilTo = null;
            document.body.classList.remove('mf-veil-right');
        }, ms || 1400);
    }
    // 上一轮留下的遮罩不能在下一轮开始时还挂着（否则新页面会被莫名藏住）
    function clearVeils() {
        if (mtopVeilTo) { clearTimeout(mtopVeilTo); mtopVeilTo = null; }
        if (rightVeilTo) { clearTimeout(rightVeilTo); rightVeilTo = null; }
        document.body.classList.remove('mf-no-mtop', 'mf-veil-right');
    }

    function buildMobileNav() {
        let nav = document.getElementById(NAV_ID);
        if (!nav) {
            nav = document.createElement('div');
            nav.id = NAV_ID;
            nav.innerHTML = ['home', 'chats', 'create', 'ext', 'me'].map(k =>
                '<div class="mf-bn-item" data-bn="' + k + '"><i class="mf-bn-dot"></i>' + NAV_ICONS[k] + '</div>').join('');
            nav.addEventListener('click', (e) => {
                e.stopPropagation();
                const it = e.target.closest('[data-bn]');
                if (!it) return;
                const k = it.dataset.bn;
                clearVeils();
                pageCurtain(200);
                if (k === 'home') {
                    // 1号＝主页面：关掉所有子页面直接回首页，再点一次也是回首页
                    hideTopBarBriefly();
                    veilCharsPanel();
                    setNavActive('home');
                    closeChatsPage();
                    closeMobileDrawers();
                    endPreviewChatBg();
                    // 不再点「角色列表」：从编辑表单回主页时点它会把整张列表重绘一遍，
                    // 屏幕上就是「先闪一下角色列表」。编辑表单留在原地，下次进「创建」时再收。
                    goWelcome();
                } else if (k === 'chats') {
                    // 2号＝消息：整页列出全部聊天存档
                    // 从聊天页进来时先把角色导航栏盖掉，别让它在新页面上闪一下
                    hideTopBarBriefly();
                    veilCharsPanel();
                    setNavActive('chats');
                    closeMobileDrawers();
                    // 这里不再点「角色列表」：那会整张重绘，就是「点消息卡一下」的来源。
                    // 编辑表单留在原处不动，等下次进「创建」时再收。
                    openChatsPage();
                } else if (k === 'create') {
                    // 3号＋＝角色管理（列表 + 新建 + 世界书），页面化不是弹窗
                    hideTopBarBriefly();
                    setNavActive('create');
                    closeChatsPage();
                    // 已经停在列表页时不必再点一次「角色列表」，那会白白重绘整张列表（手机上就是那一下卡）
                    // 但抽屉没开、或正停在编辑表单上时，必须点一次把它带回列表状态
                    if (!rightNavOpen() || charEditorOpen() || popupOpen()) resetCharsPanel();
                    ctTab = 'chars';
                    ensureCharsTabs();
                    enterCreateTransition();
                    openDrawerById('rightNavHolder', true);
                    fireClick('#rm_button_create');
                    // 抽屉刚展开时那一下点击偶尔会被 ST 自己的面板动画吃掉，补一次（成功就不再补）
                    setTimeout(() => { if (!charEditorOpen()) fireClick('#rm_button_create'); }, 280);
                } else if (k === 'ext') {
                    // 4号＝扩展程序
                    hideTopBarBriefly();
                    setNavActive('ext');
                    closeChatsPage();
                    openDrawerById('extensions-settings-button', true);
                } else if (k === 'me') {
                    // 5号＝用户设定管理（Persona Management）：默认停在面具列表
                    hideTopBarBriefly();
                    setNavActive('me');
                    closeChatsPage();
                    setPersonaView('list');
                    openDrawerById('persona-management-button', true);
                }
            });
            document.body.appendChild(nav);
            setNavActive('home');
        }
        ensureCharsTabs();
    }

    // 回主页面：已经不在欢迎页就点“关闭聊天”，回到最近聊天列表
    function goWelcome() {
        if (document.querySelector('#chat .welcomePanel')) return;
        const closeChat = document.querySelector('#option_close_chat');
        if (closeChat) fireClick('#option_close_chat');
    }

    function expandRecentChats() {
        const show = document.querySelector('.welcomePanel .showRecentChats');
        if (show) show.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }

    // 进「新建角色」的一瞬间先把角色列表压住，等编辑表单出现再放出来；
    // 0.9.54 起改用 requestAnimationFrame 轮询 + 800ms 硬上限：
    // 以前用 30ms 定时器 + 2.5 秒上限，遮罩把面板也藏了，导致检测永远为 false，
    // 每次点＋都要干等满 2.5 秒，手机上就是那一下卡死感。
    let createWatchIv = null;
    let createWatchTo = null;
    function endCreateTransition() {
        if (createWatchIv) {
            cancelAnimationFrame(createWatchIv);
            clearInterval(createWatchIv);
            createWatchIv = null;
        }
        if (createWatchTo) { clearTimeout(createWatchTo); createWatchTo = null; }
        document.body.classList.remove('mf-creating');
    }
    function enterCreateTransition() {
        if (editorPageOpen()) return;
        document.body.classList.add('mf-creating');
        if (createWatchIv) { cancelAnimationFrame(createWatchIv); clearInterval(createWatchIv); }
        // 桌面/后台标签页里 rAF 可能被节流，兜一条纯计时器的保险，最长也就 1 秒
        if (createWatchTo) clearTimeout(createWatchTo);
        createWatchTo = setTimeout(endCreateTransition, 1000);
        const t0 = performance.now();
        const tick = () => {
            createWatchIv = null;
            if (editorPageOpen() || performance.now() - t0 > 1000) { endCreateTransition(); return; }
            createWatchIv = requestAnimationFrame(tick);
        };
        createWatchIv = requestAnimationFrame(tick);
    }

    // 右侧抽屉是不是已经展开着
    function rightNavOpen() {
        const panel = document.getElementById('right-nav-panel');
        if (!panel) return false;
        return !panel.classList.contains('closedDrawer');
    }

    // 角色详情弹窗是不是开着
    function popupOpen() {
        const p = document.getElementById('character_popup');
        if (!p) return false;
        return getComputedStyle(p).display !== 'none';
    }

    // 当前是不是停在「创建 / 编辑角色」的表单上（不是列表）
    function charEditorOpen() {
        const b = document.getElementById('rm_ch_create_block');
        if (!b) return false;
        const st = getComputedStyle(b);
        return st.display !== 'none' && b.getBoundingClientRect().height > 0;
    }

    // 把角色面板复位到“角色列表”，避免上次点＋留下的新建角色表单串到别的页面
    function resetCharsPanel() {
        const popup = document.querySelector('#character_popup');
        if (popup && getComputedStyle(popup).display !== 'none') {
            fireClick('#character_cross');
        }
        const btn = document.querySelector('#rm_button_characters');
        if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }

    let mobileCloseBound = false;

    // 有没有弹出层（新建面具、输入名字、确认框等）正开着
    function isPopupOpen() {
        const sc = document.getElementById('shadow_popup');
        if (!sc || !sc.isConnected) return false;
        const st = getComputedStyle(sc);
        return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) !== 0;
    }

    function bindMobileOutsideClose() {
        if (mobileCloseBound) return;
        mobileCloseBound = true;
        // 只有「点聊天区空白处」才收起手机端抽屉，像 mufy 那样。
        // 抽屉内部、弹窗内部的任何点击都不算点空白：否则在用户设定 / 新建面具里
        // 点一下输入框，抽屉就被关掉，人直接被弹回主页面。
        document.addEventListener('pointerdown', (e) => {
            if (!document.body.classList.contains('mufy-mobile')) return;
            const t = e.target;
            if (!t || typeof t.closest !== 'function') return;
            if (t.closest('#' + MOBILE_ID) || t.closest('#' + PANEL_ID)
                || t.closest('#' + FAB_ID) || t.closest('#' + NAV_ID)
                || t.closest('.mf-temp') || t.closest('#mufy-temp')) return;
            // 抽屉本身（含 .drawer-content）里的操作一律不动
            if (t.closest('.drawer') || t.closest('.drawer-content')
                || t.closest('#top-settings-holder')) return;
            // 弹窗（#shadow_popup > #dialogue_popup > .popup）
            if (t.closest('.popup') || t.closest('#shadow_popup')
                || t.closest('#dialogue_popup') || t.closest('#movingDivs')) return;
            // 弹窗开着时，整屏都不收起抽屉
            if (isPopupOpen()) return;
            // 只认聊天区 / 消息页里的空白点击
            if (!t.closest('#chat') && !t.closest('#' + CHATS_ID)) return;
            closeMobileDrawers();
        }, true);
    }

    // 当前停在哪个页面，就给底部导航哪一个高亮（不再只靠点击时手点）
    const DRAWER_TAB = {
        'rightNavHolder': 'create',
        'WI-SP-button': 'create',
        'backgrounds-button': 'home',
        'extensions-settings-button': 'ext',
        // API 连接配置从主页面进，底部导航就留在主页面，不跳到用户面具管理
        'ai-config-button': 'home',
        'advanced-formatting-button': 'ext',
        'persona-management-button': 'me',
        'user-settings-button': 'me',
    };

    function autoNavKey() {
        // 「API 连接」抽屉挂在用户设定那套抽屉里，先按住这一条：从主页面进来的都算主页面
        const lnp = document.getElementById('left-nav-panel');
        if (lnp) {
            const shown = !lnp.classList.contains('closedDrawer')
                && lnp.getBoundingClientRect().width > 0
                && getComputedStyle(lnp).display !== 'none';
            if (shown) return 'home';
        }
        const open = document.querySelector('.drawer-content.openDrawer');
        if (open) {
            const d = open.closest('.drawer');
            const id = d ? d.id : '';
            if (id && DRAWER_TAB[id]) return DRAWER_TAB[id];
            if (open.id === 'Backgrounds') return 'home';
            if (open.id === 'left-nav-panel' || /^api/i.test(id)) return 'home';
            if (d && d.closest('#top-settings-holder')) return 'home';
        }
        if (document.body.classList.contains('mufy-chats-open')) return 'chats';
        if (document.querySelector('#chat .welcomePanel')) return 'home';
        // 有聊天、没抽屉：就是聊天页
        if (document.querySelector('#chat .mes')) return 'chats';
        return 'home';
    }

    function syncBnav() {
        const nav = document.getElementById(NAV_ID);
        if (!nav) return;
        // 手机端底部导航常驻：主页面、消息页、角色/扩展/设置页都在，正在聊天时也在
        const welcome = !!document.querySelector('#chat .welcomePanel');
        const page = !!document.querySelector('.drawer-content.openDrawer');
        const chatsOpen = document.body.classList.contains('mufy-chats-open');
        nav.classList.remove('hide');
        // 永远压在 body 最后一个子节点上，避免被某个页面自己的层叠上下文盖住
        if (document.body.lastElementChild !== nav) document.body.appendChild(nav);
        document.body.classList.add('mufy-bnav-on');
        document.body.classList.toggle('mufy-welcome', welcome && !chatsOpen && !page);
        document.body.classList.toggle('mufy-page', page || chatsOpen);
        syncModalState();
        if (page) ensureCharsTabs();
        setNavActive(autoNavKey());
    }

    // 弹窗（新建面具、输入名字、确认框…）开着时，底部导航必须让位。
    // 它的 z-index(99999) 比酒馆弹窗(#shadow_popup 9999) 高，
    // 不改的话弹窗下半截被导航压住，点那儿等于点了导航的「主页面」，人就被弹回首页。
    function syncModalState() {
        const on = document.body.classList.contains('mufy-mobile') && isPopupOpen();
        document.body.classList.toggle('mufy-modal-open', on);
    }

    // 手机端背景：默认不吃酒馆的背景层（那层就是 #bg1）。
    // 只有用户真的在「背景」抽屉里换了一张图之后，才把这层放出来显示。
    let bgArmed = false;
    let bgSnap = '';
    function armBackgroundPicker() {
        const bg = document.getElementById('bg1');
        bgSnap = bg ? (bg.style.backgroundImage || '') : '';
        bgArmed = true;
    }
    function syncBackground() {
        const bg = document.getElementById('bg1');
        if (!bg) return;
        const raw = (bg.style.backgroundImage || '').trim();
        const hasImage = !!raw && raw !== 'none' && !/__transparent\.png/i.test(raw);
        if (bgArmed && raw !== bgSnap) {
            bgArmed = false;
            bgSnap = raw;
            document.body.classList.toggle('mufy-bg-on', hasImage);
        }
        if (document.body.classList.contains('mufy-bg-on') && !hasImage) {
            document.body.classList.remove('mufy-bg-on');
        }
    }

    /* ---------- 聊天页：角色图铺成整屏背景，模糊 / 透明度可调 ---------- */
    const CHATBG_KEY = 'wbd_chat_bg_v2';   // 清晰度 0 = 完全清晰 / 100 = 最强虚化；亮度 0 = 全黑 / 100 = 原图亮度
    const CHATBG_OLD = 'wbd_chat_bg_v1';

    function chatBgAll() {
        try {
            const raw = localStorage.getItem(CHATBG_KEY);
            if (raw) return JSON.parse(raw) || {};
            // 一次性把旧键迁过来：旧「模糊程度 blur」0=清晰，跟新「清晰度」同向；中间版「清晰度(100=清晰)」要取反
            const old = JSON.parse(localStorage.getItem(CHATBG_OLD) || '{}') || {};
            const out = {};
            Object.keys(old).forEach((k) => {
                const o = old[k] || {};
                const c = { clarity: 0, bright: 100 };
                if (o.blur !== undefined) c.clarity = Number(o.blur);
                else if (o.clarity !== undefined) c.clarity = 100 - Number(o.clarity);
                if (o.bright !== undefined) c.bright = Number(o.bright);
                else if (o.opacity !== undefined) c.bright = Number(o.opacity);
                out[k] = c;
            });
            try { localStorage.setItem(CHATBG_KEY, JSON.stringify(out)); } catch { /* 忽略 */ }
            return out;
        } catch { return {}; }
    }
    // 值按角色（avatar 文件名）存，__default 是没单独调过的角色用的基准
    function chatBgCfg(key) {
        const all = chatBgAll();
        const cfg = Object.assign({ clarity: 0, bright: 100, imgBright: 100 }, all.__default || {}, (key && all[key]) || {});
        cfg.clarity = Math.max(0, Math.min(100, isFinite(Number(cfg.clarity)) ? Number(cfg.clarity) : 0));
        cfg.bright = Math.max(0, Math.min(100, isFinite(Number(cfg.bright)) ? Number(cfg.bright) : 100));
        cfg.imgBright = Math.max(0, Math.min(100, isFinite(Number(cfg.imgBright)) ? Number(cfg.imgBright) : 100));
        return cfg;
    }
    function chatBgSet(key, patch) {
        const all = chatBgAll();
        const k = key || '__default';
        all[k] = Object.assign({}, all[k] || {}, patch);
        try { localStorage.setItem(CHATBG_KEY, JSON.stringify(all)); } catch { /* 忽略 */ }
    }
    function activeAvatarFile() {
        const c = ctx();
        const ch = c && c.characters ? c.characters[c.characterId] : null;
        return ch && ch.avatar ? ch.avatar : '';
    }
    // 这个角色到底有没有真图：空、none、之前加载失败过的一律当「没图」
    const bgBadAva = new Set();
    function ensureChatBgLayer() {
        let el = document.getElementById('mf-chat-bg');
        if (el) return el;
        el = document.createElement('div');
        el.id = 'mf-chat-bg';
        el.innerHTML = '<img class="mf-cbg-img" alt=""><div class="mf-cbg-scrim"></div>';
        // 没图的角色（avatar 为空 / none / 文件不存在）：别让这张图留在层上闪一下
        const im = el.querySelector('.mf-cbg-img');
        im.addEventListener('error', () => {
            const src = im.getAttribute('src') || '';
            const m = src.match(/\/characters\/(.+)$/);
            if (m) { try { bgBadAva.add(decodeURIComponent(m[1])); } catch { /* 忽略 */ } }
            im.removeAttribute('src');
            im.removeAttribute('data-src');
            el.classList.remove('on');
            document.body.classList.remove('mufy-chatbg', 'mufy-chatbg-pre');
        });
        document.body.appendChild(el);
        ensureChatVeil();
        return el;
    }
    // 这个角色到底有没有真图：空、none、之前加载失败过的一律当「没图」
    function hasCharImg(ava) {
        if (!ava) return false;
        if (/^\s*none\s*$/i.test(ava)) return false;
        if (bgBadAva.has(ava)) return false;
        return true;
    }
    function ensureChatVeil() {
        let v = document.getElementById('mf-dim');
        if (!v) {
            v = document.createElement('div');
            v.id = 'mf-dim';
            document.body.appendChild(v);
        }
        return v;
    }
    function ensureChatBgSharpen() {
        if (document.getElementById('mf-cbg-sharpen-svg')) return;
        try {
            const ns = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(ns, 'svg');
            svg.id = 'mf-cbg-sharpen-svg';
            svg.setAttribute('width', '0');
            svg.setAttribute('height', '0');
            svg.style.cssText = 'position:absolute;left:-9999px;top:0;width:0;height:0;pointer-events:none';
            svg.innerHTML = '<filter id="mf-cbg-sharpen" x="0" y="0" width="100%" height="100%">'
                + '<feConvolveMatrix order="3" preserveAlpha="true" edgeMode="duplicate" divisor="1" '
                + 'kernelMatrix="0 -0.6 0 -0.6 3.4 -0.6 0 -0.6 0"/></filter>';
            document.body.appendChild(svg);
        } catch { /* 忽略 */ }
    }
    // 亮度＝手机屏幕亮度：一层纯黑帘子盖住整屏（照片/消息/输入栏/底部导航一起变暗）
    function ensureChatVeil() {
        let v = document.getElementById('mf-dim');
        if (!v) {
            v = document.createElement('div');
            v.id = 'mf-dim';
            document.body.appendChild(v);
        }
        return v;
    }
    // 只在「真的在跟某个角色聊天」时铺背景：主页 / 消息列表 / 创建页都不铺
    function chatPageOpen() {
        if (document.querySelector('#chat .welcomePanel')) return false;
        const b = document.body;
        if (b.classList.contains('mufy-welcome')) return false;
        if (b.classList.contains('mufy-page')) return false;
        if (b.classList.contains('mufy-chats-open')) return false;
        const cr = document.getElementById('rm_ch_create_block');
        if (cr && cr.offsetParent !== null) return false;
        return !!document.querySelector('#chat .mes');
    }
    // 点开某个聊天时先用它的角色图把背景铺上，避免「先闪一下酒馆背景、再变角色图」
    let chatBgPendingTo = null;
    let chatBgPendingAva = '';
    function previewChatBg(avatar) {
        if (!hasCharImg(avatar)) {
            // 这个角色没有图：不铺背景，也就不会闪出酒馆那张默认问号头像
            chatBgPendingAva = '';
            if (chatBgPendingTo) { clearTimeout(chatBgPendingTo); chatBgPendingTo = null; }
            const layer0 = ensureChatBgLayer();
            layer0.classList.remove('on');
            document.body.classList.remove('mufy-chatbg', 'mufy-chatbg-pre');
            return;
        }
        chatBgPendingAva = avatar;
        const el = ensureChatBgLayer();
        const img = el.querySelector('.mf-cbg-img');
        const url = '/characters/' + encodeURIComponent(avatar);
        if (img.getAttribute('data-src') !== url) {
            img.setAttribute('data-src', url);
            img.src = url;
        }
        const cfg = chatBgCfg(avatar);
        applyChatBgFilter(img, cfg.clarity, cfg.bright, cfg.imgBright);
        el.classList.add('on');
        // 先把主页那层磨砂撤掉，否则点进聊天的一瞬间还盖着「主页玻璃」
        document.body.classList.remove('mufy-welcome');
        document.body.classList.add('mufy-chatbg', 'mufy-chatbg-pre');
        const veil = ensureChatVeil();
        const dimV = (100 - cfg.bright) / 100;
        veil.style.opacity = String(dimV);
        veil.style.display = cfg.bright < 100 ? 'block' : 'none';
        if (chatBgPendingTo) clearTimeout(chatBgPendingTo);
        // 打开失败/退回首页时兜底撤掉，别让角色图一直挂在主页面上
        chatBgPendingTo = setTimeout(() => {
            chatBgPendingTo = null;
            document.body.classList.remove('mufy-chatbg-pre');
            syncChatBg();
        }, 4000);
    }
    function endPreviewChatBg() {
        if (chatBgPendingTo) { clearTimeout(chatBgPendingTo); chatBgPendingTo = null; }
        chatBgPendingAva = '';
        document.body.classList.remove('mufy-chatbg-pre');
    }

    function syncChatBg() {
        const ava = (document.body.classList.contains('mufy-chatbg-pre') && chatBgPendingAva) ? chatBgPendingAva : activeAvatarFile();
        const el = ensureChatBgLayer();
        const img = el.querySelector('.mf-cbg-img');
        // 高清：直接用原图 /characters/<file>，不用缩略图；没图的角色一律不铺
        const url = hasCharImg(ava) ? '/characters/' + encodeURIComponent(ava) : '';
        if (url && img.getAttribute('data-src') !== url) {
            img.setAttribute('data-src', url);
            img.src = url;
        }
        const cfg = chatBgCfg(ava);
        const pre = document.body.classList.contains('mufy-chatbg-pre');
        const on = !!url && document.body.classList.contains('mufy-mobile') && (chatPageOpen() || pre);
        if (chatPageOpen() && pre) endPreviewChatBg();
        el.classList.toggle('on', on);
        document.body.classList.toggle('mufy-chatbg', on);
        // 清晰度 0 = 完全清晰（blur 0、无遮罩），100 = 最强虚化；亮度 0 = 全黑，100 = 原图最高亮度
        applyChatBgFilter(img, cfg.clarity, cfg.bright, cfg.imgBright);
        const veil = ensureChatVeil();
        const dimV = (100 - cfg.bright) / 100;
        veil.style.opacity = on ? String(dimV) : '0';
        veil.style.display = on && cfg.bright < 100 ? 'block' : 'none';
        if (!on) document.documentElement.style.setProperty('--mf-dim', '0');
        img.style.opacity = '1';
        const panel = document.getElementById('mufy-bgpanel');
        if (panel) {
            panel.querySelectorAll('[data-bgp]').forEach((r) => { r.value = String(Math.round(Number(cfg[r.dataset.bgp]))); });
            panel.querySelectorAll('[data-bgp-val]').forEach((s) => { s.textContent = Math.round(Number(cfg[s.dataset.bgpVal])) + '%'; });
        }
    }
    function applyChatBgFilter(img, clarity, bright, imgBright) {
        const cl = Math.max(0, Math.min(100, Number(clarity)));
        const br = Math.max(0, Math.min(100, Number(bright)));
        const ib = Math.max(0, Math.min(100, Number(imgBright === undefined ? 100 : imgBright)));
        // 清晰度最大只到 15px：够看出"虚化"，又不至于糊成一团色块
        const blurPx = cl / 100 * 15;
        const parts = [];
        if (blurPx > 0.05) parts.push('blur(' + blurPx.toFixed(2) + 'px)');
        // 背景亮度：只压这张图，0 = 纯黑底，顶栏/正文/输入栏/底部导航都不受影响
        if (ib < 99.5) parts.push('brightness(' + (ib / 100).toFixed(3) + ')');
        img.style.filter = parts.length ? parts.join(' ') : 'none';
        // 模糊时按比例放大，避免糊了以后四周露出发黑底边；清晰状态保持 1:1
        img.style.transform = blurPx > 0.05 ? 'scale(' + (1 + blurPx * 0.008).toFixed(3) + ')' : 'scale(1)';
        // 整屏亮度：0 = 整屏全黑，100 = 原图最高亮度，跟手机亮度一个意思
        document.documentElement.style.setProperty('--mf-dim', String((100 - br) / 100));
    }
    function setChatBgPref(kind, val) {
        chatBgSet(activeAvatarFile() || '__default', { [kind]: Number(val) });
        // 拖动当下就生效，不等 1.2s 轮询，也不依赖角色 id 解析
        const img = document.querySelector('#mf-chat-bg .mf-cbg-img');
        const panel = document.getElementById('mufy-bgpanel');
        if (img && panel) {
            const rd = (name, dft) => {
                const r = panel.querySelector('[data-bgp="' + name + '"]');
                return r ? Number(r.value) : dft;
            };
            const cl = kind === 'clarity' ? Number(val) : rd('clarity', 0);
            const br = kind === 'bright' ? Number(val) : rd('bright', 100);
            const ib = kind === 'imgBright' ? Number(val) : rd('imgBright', 100);
            applyChatBgFilter(img, cl, br, ib);
        }
        syncChatBg();
    }
    function toggleBgPanel(force) {
        const p = document.getElementById('mufy-bgpanel');
        if (!p) return;
        const on = force === undefined ? !p.classList.contains('on') : !!force;
        p.classList.toggle('on', on);
        if (on) { syncChatBg(); toggleMsgPanel(false); }
        syncTopDrop();
    }

    function syncMobile() {
        const mobile = !!state.layout && isMobile();
        syncBackground();
        syncChatBg();
        document.body.classList.toggle('mufy-mobile', mobile);
        if (mobile) {
            buildMobileBar();
            buildMobileNav();
            bindMobileOutsideClose();
            syncBnav();
        } else {
            document.getElementById(MOBILE_ID)?.remove();
            document.getElementById(NAV_ID)?.remove();
            document.getElementById('mufy-msgpanel')?.remove();
            document.getElementById('mufy-bgpanel')?.remove();
            document.getElementById('mf-dim')?.remove();
            closeChatsPage();
            document.body.classList.remove('mufy-bnav-on', 'mufy-welcome', 'mufy-page', 'mufy-modal-open');
        }
    }

    function syncLayout() {
        document.body.classList.toggle('mufy-layout', !!state.layout);
        document.body.classList.toggle('mufy-side-hidden', !state.side);
        if (state.layout) {
            buildRail();
            buildProfile();
            refreshProfile();
            const panel = document.getElementById(PANEL_ID);
            if (panel && panel.classList.contains('mf-show')) {
                const left = parseFloat(panel.style.left || '0');
                if (!left || left < 92) panel.style.left = '92px';
            }
        } else {
            document.getElementById(RAIL_ID)?.remove();
            document.getElementById(PROFILE_ID)?.remove();
            document.getElementById(SIDE_TOGGLE_ID)?.remove();
            document.body.style.removeProperty('--mfy-char-bg');
        }
        syncMobile();
    }

    let timer = null;
    function schedule() {
        clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            if (state.open) render();
            renderInline();
            syncChatCss();
        }, DEBOUNCE);
    }

    function buildPanel() {
        if (document.getElementById(PANEL_ID)) return;
        const el = document.createElement('div');
        el.id = PANEL_ID;
        el.innerHTML = `
<div class="mf-head" data-drag>
  <span class="mf-title">willbedark 实时预览</span>
  <span class="mf-status"></span>
  <div class="mf-actions">
    <button class="mf-btn" data-act="css" title="自定义 CSS">CSS</button>
    <button class="mf-btn" data-act="refresh" title="重新渲染">⟳</button>
    <button class="mf-btn" data-act="close" title="收起">✕</button>
  </div>
</div>
<div class="mf-body">
  <div class="mf-css-wrap" hidden>
    <textarea class="mf-css" spellcheck="false" placeholder=".mfy-bubble { border-radius: 20px; }&#10;/* 这段 CSS 会实时套到预览和聊天界面 */"></textarea>
  </div>
  <iframe class="mf-frame" sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-modals" title="角色卡预览"></iframe>
</div>
<div class="mf-foot">
  <label class="mf-chk"><input type="checkbox" data-flag="showExamples"> 示例对话</label>
  <label class="mf-chk"><input type="checkbox" data-flag="applyToChat"> 套到聊天界面</label>
  <label class="mf-chk"><input type="checkbox" data-flag="scopeCss"> 只作用于聊天区</label>
  <button class="mf-btn mf-apply" data-act="apply" title="把这段 CSS 固化到当前聊天窗口">确认应用</button>
</div>
<div class="mf-resize" data-resize></div>`;
        document.body.appendChild(el);

        // 面板里的点击不要冒泡出去：酒馆在 document 上监听 click，会顺手把所有抽屉关掉
        el.addEventListener('click', (e) => e.stopPropagation());
        el.addEventListener('dblclick', (e) => e.stopPropagation());

        const frame = el.querySelector('.mf-frame');
        frame.srcdoc = BASE_HTML;

        const cssArea = el.querySelector('.mf-css');
        cssArea.value = state.userCss;
        syncApplyBtn();


        el.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const act = btn.dataset.act;
            if (act === 'mode') {
                state.mode = state.mode === 'chat' ? 'raw' : 'chat';
                btn.textContent = state.mode === 'raw' ? 'HTML' : '对话';
                save(); render();
            } else if (act === 'theme') {
                state.theme = state.theme === 'dark' ? 'light' : 'dark';
                btn.textContent = state.theme === 'light' ? '☀' : '☾';
                save(); render();
            } else if (act === 'apply') {
                const k = chatKey();
                const cur = (state.userCss || '').trim();
                const applied = appliedOf(k);
                if (!cur) {
                    btn.textContent = '先写点 CSS';
                    setTimeout(syncApplyBtn, 1200);
                } else if (applied && applied.css.trim() === cur) {
                    setAppliedOf(k, '', false);
                    syncChatCss();
                } else {
                    setAppliedOf(k, state.userCss, state.scopeCss);
                    syncChatCss();
                }
                save();
            } else if (act === 'css') {
                const wrap = el.querySelector('.mf-css-wrap');
                wrap.hidden = !wrap.hidden;
                if (!wrap.hidden) cssArea.focus();
            } else if (act === 'refresh') {
                render(); syncChatCss();
            } else if (act === 'close') {
                closePanel();
            }
        });

        cssArea.addEventListener('input', () => {
            state.userCss = cssArea.value;
            save(); schedule();
        });

        el.querySelectorAll('[data-flag]').forEach(cb => {
            const flag = cb.dataset.flag;
            cb.checked = !!state[flag];
            cb.addEventListener('change', () => {
                state[flag] = cb.checked;
                save();
                if (flag === 'skin') syncSkin();
                if (flag === 'layout') syncLayout();
                if (flag === 'msgActions') syncMsgActions();
                if (flag === 'applyToChat' || flag === 'scopeCss') { syncChatCss(); syncApplyBtn(); }
                syncSettingsUi();
                schedule();
            });
        });

        makeDraggable(el, el.querySelector('.mf-head'));
        makeResizable(el, el.querySelector('.mf-resize'));

        if (state.rect) setPanelRect(el, state.rect);
    }

    let userDragged = false;

    /* 拖拽结束后吞掉随后的那次 click，避免触发酒馆的「点空白处关抽屉」 */
    function swallowNextClick() {
        const block = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        document.addEventListener('click', block, true);
        setTimeout(() => document.removeEventListener('click', block, true), 120);
    }

    function makeDraggable(el, handle) {
        let sx = 0, sy = 0, ox = 0, oy = 0, on = false;
        handle.addEventListener('pointerdown', (e) => {
            if (e.target.closest('button')) return;
            on = true;
            userDragged = true;
            try { handle.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
            const r = el.getBoundingClientRect();
            ox = r.left; oy = r.top; sx = e.clientX; sy = e.clientY;
            el.style.right = 'auto'; el.style.bottom = 'auto';
            el.style.left = ox + 'px'; el.style.top = oy + 'px';
            e.preventDefault();
        });
        handle.addEventListener('pointermove', (e) => {
            if (!on) return;
            el.style.left = Math.max(0, Math.min(ox + e.clientX - sx, innerWidth - 120)) + 'px';
            el.style.top = Math.max(0, Math.min(oy + e.clientY - sy, innerHeight - 60)) + 'px';
        });
        const end = () => {
            if (!on) return;
            on = false;
            const r = el.getBoundingClientRect();
            state.rect = { left: r.left, top: r.top, width: r.width, height: r.height };
            save();
            swallowNextClick();
        };
        handle.addEventListener('pointerup', end);
        handle.addEventListener('pointercancel', end);
    }

    // 面板最小尺寸：再小就不好看也不好点了
    const MIN_W = 260;
    const MIN_H = 240;

    // 面板尺寸必须用 !important 的内联样式，否则手机会被 body.mufy-mobile 里那套
    // width/height !important 规则压回去，缩放手柄就变成摆设
    function setPanelRect(el, rect) {
        const w = Math.max(MIN_W, Math.min(rect.width, Math.max(MIN_W, innerWidth - 8)));
        const h = Math.max(MIN_H, Math.min(rect.height, Math.max(MIN_H, innerHeight - 8)));
        const l = Math.max(-2, Math.min(rect.left, innerWidth - 40));
        const t = Math.max(0, Math.min(rect.top, innerHeight - 40));
        el.style.setProperty('left', l + 'px', 'important');
        el.style.setProperty('top', t + 'px', 'important');
        el.style.setProperty('width', w + 'px', 'important');
        el.style.setProperty('height', h + 'px', 'important');
        el.style.setProperty('right', 'auto', 'important');
        el.style.setProperty('bottom', 'auto', 'important');
        el.style.setProperty('max-height', 'none', 'important');
    }

    function clearPanelRect(el) {
        ['left', 'top', 'width', 'height', 'right', 'bottom', 'max-height'].forEach(p => el.style.removeProperty(p));
    }

    function makeResizable(el, handle) {
        let on = false, sx = 0, sy = 0, w = 0, h = 0, l = 0, t = 0;

        function start(cx, cy) {
            if (on) return;
            on = true;
            userDragged = true;
            const r = el.getBoundingClientRect();
            l = r.left; t = r.top; w = r.width; h = r.height; sx = cx; sy = cy;
            // 先钉成明确像素：手机皮里 width/height 是 auto / calc，不钉住就改不动
            el.style.setProperty('width', Math.round(w) + 'px', 'important');
            el.style.setProperty('height', Math.round(h) + 'px', 'important');
            el.style.setProperty('left', Math.round(l) + 'px', 'important');
            el.style.setProperty('top', Math.round(t) + 'px', 'important');
            el.style.setProperty('right', 'auto', 'important');
            el.style.setProperty('bottom', 'auto', 'important');
            el.style.setProperty('max-height', 'none', 'important');
            // 拖拽期间让 iframe 不吃指针事件，否则鼠标划过预览区就断线
            el.classList.add('mf-resizing');
        }

        function move(cx, cy) {
            if (!on) return;
            const nw = Math.round(Math.min(Math.max(MIN_W, w + cx - sx), Math.max(MIN_W, innerWidth - l - 4)));
            const nh = Math.round(Math.min(Math.max(MIN_H, h + cy - sy), Math.max(MIN_H, innerHeight - t - 4)));
            el.style.setProperty('width', nw + 'px', 'important');
            el.style.setProperty('height', nh + 'px', 'important');
            const st = el.querySelector('.mf-status');
            if (st && !st.dataset.backup) {
                st.dataset.backup = st.textContent;
                st.textContent = '缩放到 ' + nw + ' × ' + nh;
            } else if (st) {
                st.textContent = '缩放到 ' + nw + ' × ' + nh;
            }
        }

        function end() {
            if (!on) return;
            on = false;
            el.classList.remove('mf-resizing');
            const st = el.querySelector('.mf-status');
            if (st && st.dataset.backup) {
                st.textContent = st.dataset.backup;
                delete st.dataset.backup;
            }
            const r = el.getBoundingClientRect();
            state.rect = { left: r.left, top: r.top, width: r.width, height: r.height };
            save();
            render();
            swallowNextClick();
        }

        // 1) 指针事件（鼠标 + 触屏都覆盖）
        handle.addEventListener('pointerdown', (e) => {
            if (e.button !== undefined && e.button !== 0) return;
            start(e.clientX, e.clientY);
            try { handle.setPointerCapture(e.pointerId); } catch { /* 忽略 */ }
            e.preventDefault();
            e.stopPropagation();
        });
        // 2) 鼠标兜底：有些环境 pointermove 会被 iframe / 模拟器吃掉
        handle.addEventListener('mousedown', (e) => {
            if (on || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            start(e.clientX, e.clientY);
        });
        // 3) 移动/松开都挂到 window 上，鼠标划到哪里都不会断
        window.addEventListener('pointermove', (e) => { if (on) { move(e.clientX, e.clientY); e.preventDefault(); } }, true);
        window.addEventListener('pointerup', () => { if (on) end(); }, true);
        window.addEventListener('pointercancel', () => { if (on) end(); }, true);
        window.addEventListener('mousemove', (e) => { if (on) { move(e.clientX, e.clientY); e.preventDefault(); } }, true);
        window.addEventListener('mouseup', () => { if (on) end(); }, true);

        // 触屏（pointer 事件不可用时兜底）
        handle.addEventListener('touchstart', (e) => {
            if (on || !e.touches[0]) return;
            e.preventDefault();
            e.stopPropagation();
            start(e.touches[0].clientX, e.touches[0].clientY);
        }, { passive: false });
        window.addEventListener('touchmove', (e) => {
            if (!on || !e.touches[0]) return;
            e.preventDefault();
            move(e.touches[0].clientX, e.touches[0].clientY);
        }, { passive: false, capture: true });
        window.addEventListener('touchend', () => { if (on) end(); }, true);
        window.addEventListener('touchcancel', () => { if (on) end(); }, true);
    }

    function buildFab() {
        if (document.getElementById(FAB_ID)) return;
        const fab = document.createElement('div');
        fab.id = FAB_ID;
        fab.title = 'willbedark 实时预览';
        fab.textContent = 'M';
        fab.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });
        document.body.appendChild(fab);
    }

    function openPanel() {
        buildPanel();
        const el = document.getElementById(PANEL_ID);
        el.classList.add('mf-show');
        document.getElementById(FAB_ID)?.classList.add('mf-fab-on');
        state.open = true; save();
        setTimeout(() => { render(); syncChatCss(); }, 120);
    }

    function closePanel() {
        const el = document.getElementById(PANEL_ID);
        el?.classList.remove('mf-show');
        document.getElementById(FAB_ID)?.classList.remove('mf-fab-on');
        // 收起预览就把它里面的音乐一起关掉
        unloadFrame(el && el.querySelector('.mf-frame'));
        state.open = false; save();
    }

    function togglePanel() {
        const el = document.getElementById(PANEL_ID);
        if (el && el.classList.contains('mf-show')) closePanel();
        else openPanel();
    }

    // 把 state 里的面板状态画回界面（切聊天 / 恢复状态时用）
    function applyPanelState() {
        const el = document.getElementById(PANEL_ID);
        if (!el) return;
        const modeBtn = el.querySelector('[data-act="mode"]');
        const themeBtn = el.querySelector('[data-act="theme"]');
        if (modeBtn) modeBtn.textContent = state.mode === 'raw' ? 'HTML' : '对话';
        if (themeBtn) themeBtn.textContent = state.theme === 'light' ? '☀' : '☾';
        const cssArea = el.querySelector('.mf-css');
        if (cssArea && cssArea.value !== state.userCss) cssArea.value = state.userCss;
        if (state.rect) setPanelRect(el, state.rect);
        else clearPanelRect(el);
        el.classList.toggle('mf-show', !!state.open);
        document.getElementById(FAB_ID)?.classList.toggle('mf-fab-on', !!state.open);
        if (state.open) render();
        syncChatCss();
    }

    // 换聊天时：先把上一份状态存回去，再把当前聊天自己那份取出来
    function syncScope() {
        const k = chatKey();
        if (k === scopeKey) return;
        if (scopeKey) state.scope[scopeKey] = snapPanel();
        const seen = !!state.scope[k];
        // 首次进入的聊天：面板是否开着沿用当前可见性，但位置、模式、CSS 都从干净状态开始
        const snap = seen ? state.scope[k] : { open: !!state.open, rect: null, mode: 'chat', theme: state.theme, userCss: '' };
        applySnap(snap);
        scopeKey = k;
        pruneScope();
        save();
        applyPanelState();
    }

    function editorOpen() {
        const panel = document.getElementById('right-nav-panel');
        if (!panel) return false;
        return !panel.classList.contains('closedDrawer') && panel.offsetWidth > 0;
    }

    const WATCH_IDS = new Set(FIELDS.flatMap(f => f.ids).concat(NAME_IDS));

    function attach() {
        const onEdit = (e) => {
            const t = e.target;
            if (!t || !t.id || !WATCH_IDS.has(t.id)) return;
            schedule();
        };
        document.addEventListener('input', onEdit, true);
        document.addEventListener('change', onEdit, true);

        let last = null;
        setInterval(() => {
            const open = editorOpen();
            if (open === last) return;
            last = open;
            if (open) {
                // 进角色列表/编辑页：底部停靠预览立刻挂上，不要等 2 秒轮询
                ensureCreatePreview();
                schedule();
            } else if (state.open && !userDragged) {
                ensureCreatePreview();
                // 用户自己拖过面板就当他要用，不再自动收起
                closePanel();
            } else {
                ensureCreatePreview();
            }
        }, 400);

        // 直接点「新建角色」也走同一套过渡；点返回/切页立刻收掉遮蔽
        document.addEventListener('click', (e) => {
            const t = e.target;
            if (!t || typeof t.closest !== 'function') return;
            if (t.closest('#rm_button_create')) enterCreateTransition();
            // 角色面板里任何点击都可能是在切到创建/编辑页，立刻把「窗口美化 / HTML开场」字段挂上去，别等 600ms 那轮
            if (t.closest('#right-nav-panel') || t.closest('#rm_button_characters')) setTimeout(ensureTheaterField, 120);
            if (t.closest('#rm_button_back') || t.closest('#rm_button_characters') || t.closest('#mufy-bnav [data-bn]')) endCreateTransition();
            // 保存角色后，把「HTML开场 / 窗口美化」写回角色卡（不参与提示词）
            if (t.closest('#create_button')) setTimeout(saveTheater, 1000);
        }, true);

        // 点小球：展开/收起这一条消息的按钮，同时把别的收起来
        document.addEventListener('click', (e) => {
            const ball = e.target.closest('.mfy-ball');
            if (!ball) return;
            e.preventDefault();
            e.stopPropagation();
            const mes = ball.closest('.mes');
            if (!mes) return;
            const willOpen = !mes.classList.contains('mfy-btn-open');
            document.querySelectorAll('#chat .mes.mfy-btn-open').forEach(m => m.classList.remove('mfy-btn-open'));
            mes.classList.toggle('mfy-btn-open', willOpen);
        }, true);

        // 点三个点里的「续写」= 点原生续写键
        document.addEventListener('click', (e) => {
            const t = e.target;
            if (!t || typeof t.closest !== 'function') return;
            const btn = t.closest('#chat .mfy-continue');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            const native = document.getElementById('mes_continue');
            if (native) native.click();
        }, true);
    }

    /* ---------- 扩展程序页：英文文案汉化（只改文字，不改结构/排版） ---------- */

    const EXT_ZONES = ['#extensions_settings', '#extensions_settings2', '#extensionsMenu'];

    const EXT_PHRASES = [
        ["Prepended to every image prompt for this character (e.g. LoRAs, quality tags). Applies to this extension's pic prompts, and to all /sd prompts when \"Filter native /sd\" is enabled.",
            '会加在该角色每条出图提示词的最前面（例如 LoRA、质量词）。对本扩展的出图提示词生效；打开「过滤原生 /sd」后，对所有 /sd 提示词也生效。'],
        ['5 slots per character card. Only the active slot is injected via ', '每张角色卡 5 个槽位，只有当前选中的槽位会通过 '],
        [' macro. Dot = slot has content.', ' 宏注入。圆点表示该槽位已填写内容。'],
        ['Switched on or off per chat; each chat keeps its own library, even chats of the same character. Notebook of recurring locations, characters, outfits and objects, plus the image prompts caught in the last turn. Sent with the image prompt in Together, Separate and Standalone mode without extra API calls. The AI can only add entries with new names. Place ',
            '按聊天单独开关；每个聊天各存一份库，同一角色的不同聊天也互不影响。它像一本笔记本，记下反复出现的场景、人物、服装和物品，以及上一轮抓到的出图提示词。在「合并 / 分开 / 独立」模式下会随出图提示词一起发送，不额外调用 API。AI 只能以新名称新增条目。把 '],
        [' in the prompt to choose its position; otherwise it is appended. When disabled, nothing is injected.',
            ' 放进提示词可指定位置；否则追加在末尾。关闭后不会注入任何内容。'],
        ['Find trigger words and swap them in-place. Supports children (more specific variants that auto-win over parent). Click 👶 on a card to add a child.',
            '查找触发词并就地替换。支持子级（更具体的变体，优先于父级生效）。点卡片上的 👶 即可添加子级。'],
        ['0 = end of chat', '0 = 对话末尾'],
        ['Enable scene/character library for this chat', '为本聊天启用「场景 / 角色库」'],
        ['None yet. Add one below.', '还没有任何条目，在下方添加。'],
        ['ADD REPLACEMENT', '添加替换项'],
        ['e.g. Sakura Tags', '例如：Sakura 标签'],
        ['e.g. ', '例如：'],
        ['Trigger words', '触发词'],
        ['CHARACTER PROMPT', '角色提示词'],
        ['CHAR PREFIX', '角色提示词前缀'],
        ['SCENE/CHARACTER LIBRARY', '场景 / 角色库'],
        ['REPLACEMENTS', '替换规则'],
        ['Slot ', '槽位 '],
        [' for ', ' 用于 '],
        ['Prefix for ', '前缀 用于 '],
        ['Message Actions', '消息操作'],
    ];

    const EXT_WORDS = {
        a: '一个', an: '一个', the: '该', this: '本', that: '该', these: '这些', those: '那些',
        of: '的', in: '在', on: '在', at: '在', to: '到', for: '用于', from: '来自', with: '附带',
        by: '通过', as: '作为', into: '放入', over: '高于', under: '低于', between: '之间',
        and: '和', or: '或', not: '不', no: '无', all: '全部', any: '任意', each: '每个', every: '每个',
        per: '每', some: '一些', more: '更多', less: '更少', only: '仅', also: '也', but: '但',
        is: '是', are: '是', was: '曾是', be: '为', can: '可以', will: '将', may: '可能', must: '必须', should: '应当',
        use: '使用', used: '已使用', using: '使用', add: '添加', added: '已添加', remove: '移除', delete: '删除',
        save: '保存', saved: '已保存', reset: '重置', reload: '重新加载', refresh: '刷新', apply: '应用',
        enable: '启用', enabled: '已启用', disable: '停用', disabled: '已停用', toggle: '切换',
        open: '打开', close: '关闭', show: '显示', hide: '隐藏', showAll: '全部显示', expand: '展开', collapse: '收起',
        settings: '设置', setting: '设置', option: '选项', options: '选项', advanced: '高级', basic: '基础',
        name: '名称', title: '标题', label: '标签', text: '文本', value: '值', values: '数值', type: '类型',
        size: '尺寸', width: '宽度', height: '高度', length: '长度', depth: '插入深度', position: '插入位置',
        prompt: '提示词', prompts: '提示词', negative: '负面', positive: '正面', prefix: '前缀', suffix: '后缀',
        character: '角色', characters: '角色', char: '角色', persona: '用户人设', user: '用户', group: '群组',
        scene: '场景', scenes: '场景', library: '库', memory: '记忆', chat: '聊天', chats: '聊天',
        message: '消息', messages: '消息', history: '历史', turn: '轮', turns: '轮', last: '上一', first: '第一',
        image: '图像', images: '图像', picture: '图片', photo: '图片', gallery: '画廊', media: '媒体', video: '视频',
        model: '模型', models: '模型', api: '接口', key: '密钥', token: '令牌', tokens: '令牌', url: '地址',
        server: '服务器', connection: '连接', request: '请求', response: '响应', timeout: '超时', retry: '重试',
        temperature: '温度', seed: '种子', random: '随机', fixed: '固定', steps: '步数', sampler: '采样器',
        scheduler: '调度器', scale: '比例', strength: '强度', quality: '质量', style: '风格', styles: '风格',
        resolution: '分辨率', format: '格式', color: '颜色', theme: '主题', font: '字体', textarea: '文本框',
        extension: '扩展', extensions: '扩展', script: '脚本', scripts: '脚本', macro: '宏', macros: '宏',
        variable: '变量', variables: '变量', regex: '正则', preset: '预设', presets: '预设',
        translation: '翻译', translate: '翻译', language: '语言', source: '源', target: '目标', output: '输出', input: '输入',
        voice: '语音', audio: '音频', speed: '速度', pitch: '音调', volume: '音量', mute: '静音',
        management: '管理', manager: '管理器', manage: '管理', editor: '编辑器', edit: '编辑', edited: '已编辑',
        preview: '预览', generate: '生成', generated: '已生成', generation: '生成', send: '发送', sent: '已发送',
        import: '导入', export: '导出', download: '下载', upload: '上传', copy: '复制', paste: '粘贴',
        select: '选择', selected: '已选中', none: '无', default: '默认', custom: '自定义', manual: '手动',
        automatic: '自动', auto: '自动', always: '始终', never: '从不', once: '一次', again: '再次',
        current: '当前', new: '新建', old: '旧', original: '原始', native: '原生', filter: '过滤', filters: '过滤',
        global: '全局', local: '本地', private: '私有', public: '公开',
        replace: '替换', replacement: '替换项', replacements: '替换项', trigger: '触发', triggers: '触发',
        click: '点击', card: '卡片', cards: '卡片', entry: '条目', entries: '条目', list: '列表', lists: '列表',
        description: '说明', note: '备注', notes: '备注', help: '帮助', info: '信息', warning: '警告', error: '错误',
        active: '启用中', inactive: '未启用', available: '可用', unavailable: '不可用', ready: '就绪', loading: '加载中',
        total: '总计', count: '数量', number: '数量', index: '序号', id: 'ID', file: '文件', files: '文件', folder: '文件夹',
        path: '路径', directory: '目录', storage: '存储', data: '数据', database: '数据库', cache: '缓存',
        config: '配置', configuration: '配置', parameter: '参数', parameters: '参数', mode: '模式', modes: '模式',
        together: '合并', separate: '分开', standalone: '独立', inline: '内联', block: '块',
        search: '搜索', find: '查找', scan: '扫描', sync: '同步', update: '更新', updated: '已更新', install: '安装',
        detail: '详情', details: '详情', infoPanel: '信息面板', panel: '面板',
    };

    function extZh(src) {
        let out = src;
        for (const [en, zh] of EXT_PHRASES) {
            if (out.indexOf(en) !== -1) out = out.split(en).join(zh);
        }
        out = out.replace(/\b[A-Za-z][A-Za-z_-]*\b/g, (w) => EXT_WORDS[w.toLowerCase()] || w);
        return out;
    }

    const EXT_SKIP = new Set(['PRE', 'CODE', 'TEXTAREA', 'SCRIPT', 'STYLE', 'INPUT']);
    const EXT_DONE = new WeakSet();
    let extLast = 0;

    function translateExt() {
        const now = Date.now();
        if (now - extLast < 2000) return;      // 限制频率，别每个 tick 都扫一遍大树
        extLast = now;
        let budget = 800;                      // 单次最多处理 800 个文本节点，防止长卡顿
        for (const z of EXT_ZONES) {
            if (budget <= 0) break;
            const root = document.querySelector(z);
            if (!root) continue;
            // 抽屉收起时不必折腾
            if (root.getBoundingClientRect().height < 1) continue;
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
            let n = walker.nextNode();
            while (n) {
                if (EXT_DONE.has(n)) { n = walker.nextNode(); continue; }
                if (budget-- <= 0) break;
                const src = n.nodeValue;
                const pn = n.parentNode ? n.parentNode.nodeName : '';
                if (src && !EXT_SKIP.has(pn) && /[A-Za-z]{2,}/.test(src)) {
                    const zh = extZh(src);
                    if (zh !== src) n.nodeValue = zh;
                }
                EXT_DONE.add(n);
                n = walker.nextNode();
            }
            root.querySelectorAll('[placeholder],[title]').forEach((el) => {
                ['placeholder', 'title'].forEach((a) => {
                    const v = el.getAttribute(a);
                    if (v && /[A-Za-z]{2,}/.test(v)) {
                        const zh = extZh(v);
                        if (zh !== v) el.setAttribute(a, zh);
                    }
                });
            });
        }
    }

    /* ---------- 中文文案修补：让酒馆里几个叫法跟 mufy 语义对齐 ---------- */

    const TEXT_MAP = {
        '#PersonaManagement h3 span[data-i18n="Persona Management"]': '用户人设面具管理',
        '#PersonaManagement h4[data-i18n="Connections"]': '选择绑定',
        '#lock_persona_default div[data-i18n="Default"]': '全局默认',
        '#lock_persona_to_char div[data-i18n="Character"]': '绑定角色',
        '#lock_user_name div[data-i18n="Chat"]': '绑定聊天',
    };

    // 头像右边一列：图标行 → 为这个角色命名 → 标签 → 创作者注释
    // 手机端宽度不够，改成：头像 + 图标行，命名/标签/创作者注释 在头像下方竖着三排，
    // 正好落在「角色描述」上面。
    function ensureCreateRightCol() {
        const avatarDiv = document.getElementById('avatar_div');
        const avatarCtl = document.getElementById('avatar_controls');
        if (!avatarDiv || !avatarCtl) return;
        const nameDiv = document.getElementById('name_div');
        const tagsDiv = document.getElementById('tags_div');
        const notes = document.getElementById('spoiler_free_desc');
        if (!nameDiv || !tagsDiv || !notes) return;

        let col = document.getElementById('mf-right-col');
        if (!col || !col.isConnected) {
            col = document.createElement('div');
            col.id = 'mf-right-col';
            col.className = 'mf-right-col';
            avatarDiv.appendChild(col);
        }
        const icons = avatarCtl.querySelector('.form_create_bottom_buttons_block');
        if (icons && icons.parentElement !== col) col.appendChild(icons);

        const mobile = isMobile();
        let under = document.getElementById('mf-under-avatar');
        if (mobile) {
            if (!under || !under.isConnected) {
                under = document.createElement('div');
                under.id = 'mf-under-avatar';
                under.className = 'mf-under-avatar';
            }
            // 顺序：头像 → 两排按钮 → 命名/标签/创作者注释
            const bar = document.getElementById('mf-create-actions');
            if (bar && bar.parentElement === avatarDiv.parentElement) {
                if (under.previousElementSibling !== bar) avatarDiv.parentElement.insertBefore(under, bar.nextSibling);
            } else if (under.previousElementSibling !== avatarDiv) {
                avatarDiv.parentElement.insertBefore(under, avatarDiv.nextSibling);
            }
            [nameDiv, tagsDiv, notes].forEach((el) => {
                if (el.parentElement !== under) under.appendChild(el);
            });
            col.classList.add('mf-col-icons');
        } else {
            [nameDiv, tagsDiv, notes].forEach((el) => {
                if (el.parentElement !== col) col.appendChild(el);
            });
            col.classList.remove('mf-col-icons');
            if (under && under.isConnected) under.remove();
        }
    }

    // 角色卡创建页：上面一排按钮改成「世界书 · 收藏 · 高级定义 · 创建角色」图标+文字圆角块，
    // 「返回」挪到最上面 token 那一行的最左边。
    function ensureCreateActions() {
        const form = document.getElementById('form_create');
        if (!form) return;
        const world = document.getElementById('world_button');
        const create = document.getElementById('create_button_label');
        const fav = document.getElementById('favorite_button');
        const adv = document.getElementById('advanced_div');
        const anchor = document.getElementById('avatar_div');
        if (!world || !create || !anchor || !anchor.parentElement) return;

        let bar = document.getElementById('mf-create-actions');
        if (!bar || !bar.isConnected) {
            bar = document.createElement('div');
            bar.id = 'mf-create-actions';
            bar.className = 'mf-create-actions';
        }
        // 两排按钮整体挪到角色图片下面（avatar_div 之后），命名/标签/注释再往下
        if (bar.parentElement !== anchor.parentElement || bar.previousElementSibling !== anchor) {
            anchor.parentElement.insertBefore(bar, anchor.nextSibling);
        }

        const dress = (el, cls, text) => {
            if (!el) return;
            el.classList.add('mf-ca-btn', cls);
            if (!el.querySelector('.mf-ca-label')) {
                const s = document.createElement('span');
                s.className = 'mf-ca-label';
                s.textContent = text;
                el.appendChild(s);
            }
            if (el.getAttribute('title') !== text) el.setAttribute('title', text);
        };
        dress(world, 'mf-ca-world', '世界书');
        dress(fav, 'mf-ca-fav', '收藏');
        dress(adv, 'mf-ca-adv', '高级定义');
        dress(create, 'mf-ca-create', '创建角色');

        // 「更多…」下拉：外观改成同一排的圆角块，但保留原来的下拉功能，
        // 只把「Link to World Info」这条摘掉（外面已经有世界书按钮了）
        const moreLabel = document.querySelector('label[for="char-management-dropdown"]');
        const moreSel = document.getElementById('char-management-dropdown');
        if (moreLabel && moreSel) {
            moreLabel.classList.remove('flex1', 'height100p');
            moreLabel.classList.add('mf-ca-more');
            if (moreLabel.getAttribute('title') !== '更多') moreLabel.setAttribute('title', '更多');
            const first = moreSel.querySelector('option[value="default"]');
            if (first && first.textContent.trim() !== '更多...') first.textContent = '更多...';
            const worldOpt = moreSel.querySelector('option[id="set_character_world"]');
            if (worldOpt && !worldOpt.disabled) {
                worldOpt.disabled = true;
                worldOpt.hidden = true;
                worldOpt.style.display = 'none';
            }
        }

        [world, fav, adv, moreLabel, create].filter(Boolean).forEach((el, i) => {
            const cur = bar.children[i];
            if (cur !== el) bar.insertBefore(el, cur || null);
        });

        // 返回：塞进 token 那一排的最左边
        const back = document.getElementById('rm_button_back');
        const info = document.getElementById('result_info');
        if (back && info && back.parentElement !== info) {
            back.classList.add('mf-ca-back');
            info.insertBefore(back, info.firstChild);
        }
    }

    // ---------- 用户人设面具页：列表 / 详情 两级 ----------
    let personaView = 'list';
    let personaBound = false;

    function setPersonaView(view) {
        personaView = view === 'detail' ? 'detail' : 'list';
        document.body.classList.toggle('mf-persona-detail', personaView === 'detail');
        if (personaView === 'detail') ensurePersonaBack();
    }

    function ensurePersonaBack() {
        const right = document.querySelector('#PersonaManagement .persona_management_right_column');
        if (!right) return;
        let bar = document.getElementById('mf-persona-back');
        if (!bar || !bar.isConnected) {
            bar = document.createElement('div');
            bar.id = 'mf-persona-back';
            bar.className = 'mf-persona-back';
            bar.innerHTML = '<span class="mf-pb-arrow">‹</span><span>返回面具列表</span>';
            bar.addEventListener('click', (e) => {
                e.stopPropagation();
                setPersonaView('list');
            });
            right.insertBefore(bar, right.firstChild);
        }
    }

    function bindPersonaList() {
        if (personaBound) return;
        personaBound = true;
        // 面具页只当列表用：点某个面具才进详情（酒馆自己会把该面具数据填进右栏）
        document.addEventListener('click', (e) => {
            const t = e.target;
            if (!t || typeof t.closest !== 'function') return;
            if (!t.closest('#PersonaManagement')) return;
            if (t.closest('.avatar_upload') || t.closest('#avatar_upload_file')) return;
            if (t.closest('#user_avatar_block .avatar-container')) setPersonaView('detail');
            if (t.closest('#create_dummy_persona')) setTimeout(() => setPersonaView('detail'), 500);
        }, true);
    }

    // 主页面顶部：只留酒馆图标 + 名字 + 版本，放大置顶，下面压一条横线（去掉版本后面的 git 短码）
    function ensureWelcomeHead() {
        const panel = document.querySelector('.welcomePanel');
        if (!panel) return;
        const oldHead = panel.querySelector('.welcomeHeaderTitle');
        const verEl = oldHead && oldHead.querySelector('.welcomeHeaderVersionDisplay');
        const ver = verEl
            ? verEl.textContent.trim()
                // 去掉行尾的提交短码，比如 (06bde939f)
                .replace(/\s*\(\s*['"]?[0-9a-z._-]{4,}['"]?\s*\)\s*$/i, '')
                // 再去掉 'release' / 'staging' 这类渠道标记
                .replace(/\s*['"]?(release|staging|dev|beta|rc|testing)['"]?/gi, '')
                .replace(/\s{2,}/g, ' ')
                .trim()
            : '';
        let head = document.getElementById('mf-welcome-head');
        if (!head || !head.isConnected) {
            head = document.createElement('div');
            head.id = 'mf-welcome-head';
            head.className = 'mf-welcome-head';
            head.innerHTML = '<img class="mf-wh-logo" src="img/logo.png" alt="SillyTavern">'
                + '<div class="mf-wh-text"><div class="mf-wh-name">SillyTavern</div>'
                + '<div class="mf-wh-ver"></div></div>';
            panel.insertBefore(head, panel.firstChild);
            const hr = document.createElement('div');
            hr.className = 'mf-welcome-hr';
            panel.insertBefore(hr, head.nextSibling);
        }
        const verBox = head.querySelector('.mf-wh-ver');
        if (verBox && ver && verBox.textContent !== ver) verBox.textContent = ver;
    }

    // 创建角色页标记：这一页不需要顶部「列表按钮 + 快速热切换区」那一排
    function syncCreatePageFlag() {
        const blk = document.getElementById('rm_ch_create_block');
        const on = !!blk && blk.isConnected && getComputedStyle(blk).display !== 'none';
        document.body.classList.toggle('mf-at-create', on);
    }

    // 高级定义弹窗：标题居中，右上角那个 X 挪到最左边，做成「‹ 返回」
    function ensureAdvBack() {
        const cross = document.getElementById('character_cross');
        if (!cross) return;
        if (!cross.classList.contains('mf-adv-back')) {
            cross.classList.remove('fa-circle-xmark', 'fa-solid', 'fa-regular');
            cross.classList.add('mf-adv-back');
            cross.innerHTML = '<span class="mf-adv-arrow fa-solid fa-chevron-left"></span><span>返回</span>';
            cross.setAttribute('title', '返回到创建角色');
        }
    }

    // 「背景」抽屉：酒馆自己没给返回键，在标题「背景」左边补一个
    function ensureBgBack() {
        const content = document.getElementById('Backgrounds');
        if (!content || !content.isConnected) return;
        const row = content.querySelector('.bg-header-row-1');
        if (!row) return;
        if (row.querySelector('.mf-bg-back')) return;
        const btn = document.createElement('div');
        btn.className = 'mf-bg-back';
        btn.title = '返回主页面';
        btn.innerHTML = '<i class="fa-solid fa-chevron-left"></i><span>返回</span>';
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const d = stDrawers().find(x => x.id === 'backgrounds-button');
            if (d) setDrawerOpen(d, false);
            syncBnav();
        });
        row.insertBefore(btn, row.firstChild);
    }

    // 角色列表工具条：四个按钮从「只有图标」改成「图标＋文字」
    function ensureCharBarLabels() {
        [
            ['rm_button_create', '新建角色'],
            ['character_import_button', '导入角色'],
            ['external_import_button', 'url 导入角色'],
            ['rm_button_group_chats', '创建群聊'],
        ].forEach(([id, label]) => {
            const el = document.getElementById(id);
            if (!el || el.dataset.wbdLabel === '1') return;
            el.dataset.wbdLabel = '1';
            el.classList.add('mf-cbtn');
            el.title = label;
            const span = document.createElement('span');
            span.className = 'mf-cbtn-txt';
            span.textContent = label;
            el.appendChild(span);
        });
    }

    // 网格卡片封面：列表里用的是 96×144 缩略图，铺满整张卡片就糊成一坨，
    // 这里换回角色原图（/characters/<文件名> 直接服务原图，不缩）
    // 角色头像：酒馆自带的缩略图在这台机器上生成失败，接口只会回一张问号占位图，
    // 卡片看起来就是「导入成功了但人是空的」。所以列表里一律直接用角色原图。
    function ensureGridAvatars() {
        const block = document.getElementById('rm_print_characters_block');
        if (!block) return;
        block.querySelectorAll('.character_select img, .group_select img').forEach((img) => {
            const src = img.getAttribute('src') || '';
            if (!src || src.indexOf('/thumbnail') === -1) return;
            const m = /[?&]file=([^&]+)/.exec(src);
            if (!m) return;
            img.setAttribute('src', '/characters/' + m[1]);
        });
    }
    // 角色列表工具条：A-Z 排序 + 搜索挪到下一排贴右墙，上面那排四个按钮居中
    function ensureCharBarLayout() {
        const bar = document.getElementById('rm_button_bar');
        if (!bar) return;
        const sort = document.getElementById('character_sort_order');
        const search = document.getElementById('rm_button_search');
        const extras = document.getElementById('rm_buttons_container');

        let row2 = document.getElementById('mf-charrow-2');
        if (!row2 || !row2.isConnected) {
            row2 = document.createElement('div');
            row2.id = 'mf-charrow-2';
            row2.className = 'mf-charrow-2';
        }
        if (row2.previousElementSibling !== bar) bar.insertAdjacentElement('afterend', row2);

        if (extras && extras.parentElement !== row2) row2.appendChild(extras);
        if (sort && sort.parentElement !== row2) row2.appendChild(sort);
        if (search && search.parentElement !== row2) row2.appendChild(search);
    }

    // 角色创建/编辑页：实时预览钉在页面最下面（固定停靠），上面打字下面就变
    function editorPageOpen() {
        // 必须先确认右侧抽屉是开着的；抽屉收起时里面的表单仍有尺寸，
        // 只看 firstMessageWrapper 会在聊天页/列表页也冒出预览条
        const panel = document.getElementById('right-nav-panel');
        if (!panel || panel.classList.contains('closedDrawer')) return false;
        const block = document.getElementById('rm_ch_create_block');
        if (!block) return false;
        const st = getComputedStyle(block);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        return block.getBoundingClientRect().height > 0;
    }

    function ensureCreatePreview() {
        const old = document.getElementById('mf-create-preview');
        // 已经不在创建/编辑页了：预览连同它里面的音乐一起卸掉，
        // 否则回到列表 / 切到聊天或别的导航，后台还在放那首歌
        if (!editorPageOpen()) {
            if (old) {
                unloadFrame(old.querySelector('iframe'));
                old.remove();
                inlineSig = '';
            }
            return;
        }
        // 开场白的真实容器是 #firstMessageWrapper：预览直接挂成它的最后一个子节点，
        // 这样不管表单怎么重排，它永远在开场白输入框正下方
        const host = document.getElementById('firstMessageWrapper')
            || document.getElementById('first_message_div')
            || document.getElementById('rm_ch_create_block');
        if (!host) {
            if (old && old.isConnected) old.remove();
            return;
        }
        let box = old;
        if (!box || !box.isConnected) {
            box = document.createElement('div');
            box.id = 'mf-create-preview';
            box.className = 'mf-create-preview';
            inlineSig = '';
            box.innerHTML = '<div class="mf-cp-head">'
                + '<span class="mf-cp-title">实时预览</span>'
                + '<span class="mf-cp-tip">上面写 HTML / CSS，这里跟着变</span>'
                + '</div>'
                + '<div class="mf-cp-body"><iframe id="mf-inline-frame" class="mf-inline-frame" sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-modals" title="内嵌预览"></iframe></div>';
            const frame = box.querySelector('iframe');
            if (frame) {
                frame.addEventListener('load', () => renderInline(true));
                try { frame.srcdoc = BASE_HTML; } catch { /* 忽略 */ }
            }
        }
        if (box.parentElement !== host || host.lastElementChild !== box) host.appendChild(box);
        box.style.display = 'flex';
        renderInline();
    }

    // 主页整屏磨砂层：酒馆自带的模糊只盖 #sheld，屏幕最顶上会漏一条清晰的背景，
    // 这里自己铺一层从顶到底的玻璃，顶部不再有分界线
    function ensureHomeFrost() {
        if (document.getElementById('mf-home-frost')) return;
        const d = document.createElement('div');
        d.id = 'mf-home-frost';
        document.body.appendChild(d);
    }

    // 「API 连接」页（#rm_api_block）：在标题「API 连接配置」左边贴一个返回键，回主页面
    function ensureApiBack() {
        const panel = document.getElementById('rm_api_block') || document.getElementById('left-nav-panel');
        if (!panel || !panel.isConnected) return;
        let btn = document.querySelector('.mf-api-back');
        if (!btn) {
            btn = document.createElement('div');
            btn.className = 'mf-drawer-back mf-api-back';
            btn.title = '返回主页面';
            btn.innerHTML = '<i class="fa-solid fa-chevron-left"></i><span>返回</span>';
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const open = document.querySelector('.drawer-content.openDrawer');
                const d = open ? open.closest('.drawer') : stDrawers().find(x => x.id === 'ai-config-button');
                if (d) setDrawerOpen(d, false);
                const lnav = document.getElementById('left-nav-panel');
                const ld = lnav ? lnav.closest('.drawer') : null;
                if (ld) setDrawerOpen(ld, false);
                setNavActive('home');
                syncBnav();
            });
        }
        // 标题节点：最内层那个写着「API 连接配置」的小元素（h3/span 都认）
        let title = null;
        panel.querySelectorAll('h1,h2,h3,h4,h5,span,div,b,strong,label').forEach((el) => {
            if (el.classList.contains('mf-api-back') || el.closest('.mf-api-back')) return;
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (!t || t.length > 20) return;
            if (!/(API|接口)\s*连接/i.test(t)) return;
            title = el; // 后命中的更靠里
        });
        const host = title || panel;
        if (btn.parentElement !== host) host.insertBefore(btn, host.firstChild);
        host.classList.add('mf-api-title');
    }

    // 「对话补全预设 / 高级格式化设置 / 用户设置」三个页面：左上角单独一排返回键，点了回主页面
    const PAGE_BACK_TARGETS = [
        { k: 'leftnav', sel: '#left-nav-panel' },
        { k: 'advfmt', sel: '#AdvancedFormatting' },
        { k: 'userset', sel: '#user-settings-block' },
    ];
    function pageBackHome(fromEl) {
        // 先把它所在的那个抽屉关掉，再把其它抽屉一并收干净，最后回主页面
        const dc = fromEl.closest('.drawer-content');
        const d = dc ? dc.closest('.drawer') : null;
        if (d) setDrawerOpen(d, false);
        veilCharsPanel();
        closeMobileDrawers();
        closeChatsPage();
        setNavActive('home');
        syncBnav();
        endPreviewChatBg();
        goWelcome();
    }
    function ensurePageBackRows() {
        PAGE_BACK_TARGETS.forEach((t) => {
            const el = document.querySelector(t.sel);
            if (!el || !el.isConnected) return;
            let row = el.querySelector(':scope > .mf-pageback');
            if (!row) {
                row = document.createElement('div');
                row.className = 'mf-pageback';
                row.dataset.mfPb = t.k;
                row.innerHTML = '<div class="mf-pb-btn"><i class="fa-solid fa-chevron-left"></i><span>返回</span></div>';
                el.insertBefore(row, el.firstChild);
            }
            const btn = row.querySelector('.mf-pb-btn');
            if (btn && btn.dataset.mfBound !== '1') {
                btn.dataset.mfBound = '1';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    pageBackHome(el);
                });
            }
        });
    }

    // 「扩展程序」抽屉：标题单独占一排，下面压一条横线
    function ensureExtHead() {
        const block = document.getElementById('rm_extensions_block');
        if (!block || !block.isConnected) return;
        let head = document.getElementById('mf-ext-head');
        if (!head || !head.isConnected) {
            head = document.createElement('div');
            head.id = 'mf-ext-head';
            head.className = 'mf-ext-head';
            head.innerHTML = '<div class="mf-ext-title">扩展程序</div><div class="mf-ext-hr"></div>';
            block.insertBefore(head, block.firstChild);
        }
        const old = block.querySelector('.extensions_block h3[data-i18n="Extensions"]');
        if (old && old.style.display !== 'none') old.style.display = 'none';
    }

    // 「重命名」：从「更多」里提出来，做成标签上方一整排输入框 + ✓ / ✕
    function editAvatar() {
        const c = stCtx();
        if (!c) return '';
        const idx = c.characterId;
        const ch = c.characters && c.characters[idx];
        return ch && ch.avatar ? ch.avatar : '';
    }

    let wbdCsrfToken = '';

    // 酒馆 1.19 的 script.js 是 ES module，getRequestHeaders 不是全局函数，
    // 自己拼 headers 会漏掉 X-CSRF-Token，POST 一律 403。这里按优先级取。
    async function wbdHeaders() {
        const c = stCtx();
        try {
            if (c && typeof c.getRequestHeaders === 'function') return c.getRequestHeaders();
        } catch { /* 走下面的兜底 */ }
        if (typeof window.getRequestHeaders === 'function') return window.getRequestHeaders();
        if (!wbdCsrfToken) {
            try {
                const r = await fetch('/csrf-token', { cache: 'no-store' });
                const j = await r.json();
                wbdCsrfToken = (j && j.token) || '';
            } catch { /* 忽略 */ }
        }
        const h = { 'Content-Type': 'application/json' };
        if (wbdCsrfToken) h['X-CSRF-Token'] = wbdCsrfToken;
        return h;
    }

    async function doRename(name) {
        const avatar = editAvatar();
        if (!avatar || !name) return false;
        try {
            const headers = await wbdHeaders();
            const res = await fetch('/api/characters/rename', {
                method: 'POST',
                headers,
                body: JSON.stringify({ avatar_url: avatar, new_name: name }),
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            const c = stCtx();
            if (c && c.characters && c.characters[c.characterId]) {
                c.characters[c.characterId].name = name;
                if (data && data.avatar) c.characters[c.characterId].avatar = data.avatar;
            }
            if (window.toastr) window.toastr.success('已重命名为「' + name + '」', 'willbedark 工作台');
            return true;
        } catch (e) {
            if (window.toastr) window.toastr.error('重命名失败：' + (e && e.message ? e.message : e), 'willbedark 工作台');
            return false;
        }
    }

    function ensureRenameRow() {
        const tags = document.getElementById('tags_div');
        const old = document.getElementById('mf-rename-row');
        const avatar = editAvatar();
        if (!tags || !tags.isConnected || !avatar) {
            if (old && old.isConnected) old.remove();
            return;
        }
        let row = old;
        if (!row || !row.isConnected) {
            row = document.createElement('div');
            row.id = 'mf-rename-row';
            row.className = 'mf-rename-row';
            row.innerHTML = '<input class="text_pole mf-rename-input" type="text" autocomplete="off" spellcheck="false" placeholder="角色名称">'
                + '<div class="mf-rename-btn mf-rename-ok" title="确认修改"><i class="fa-solid fa-check"></i></div>'
                + '<div class="mf-rename-btn mf-rename-no" title="取消修改"><i class="fa-solid fa-xmark"></i></div>';
            const input = row.querySelector('.mf-rename-input');
            const ok = row.querySelector('.mf-rename-ok');
            const no = row.querySelector('.mf-rename-no');
            const sync = () => {
                const base = row.dataset.base || '';
                const dirty = input.value.trim() !== base && input.value.trim() !== '';
                ok.classList.toggle('on', dirty);
                no.classList.toggle('on', dirty);
            };
            input.addEventListener('input', sync);
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); ok.click(); }
                if (e.key === 'Escape') { e.preventDefault(); no.click(); }
            });
            ok.addEventListener('click', async (e) => {
                e.preventDefault(); e.stopPropagation();
                const name = input.value.trim();
                if (!name) return;
                ok.classList.add('busy');
                const okDone = await doRename(name);
                ok.classList.remove('busy');
                if (okDone) {
                    row.dataset.base = name;
                    const pole = document.getElementById('character_name_pole');
                    if (pole) pole.value = name;
                }
                sync();
            });
            no.addEventListener('click', (e) => {
                e.preventDefault(); e.stopPropagation();
                input.value = row.dataset.base || '';
                sync();
            });
            row.__sync = sync;
        }
        if (row.nextElementSibling !== tags) tags.parentElement.insertBefore(row, tags);
        const pole = document.getElementById('character_name_pole');
        const cur = (pole && pole.value ? pole.value : '')
            || (stCtx()?.characters?.[stCtx()?.characterId]?.name || '');
        const input = row.querySelector('.mf-rename-input');
        if (!row.dataset.base) {
            row.dataset.base = cur;
            input.value = cur;
        } else if (row.dataset.base !== cur) {
            // 名字被别处改了（切角色 / 保存后重载），才同步过来，别覆盖正在输入的内容
            row.dataset.base = cur;
            if (document.activeElement !== input) input.value = cur;
        }
        if (row.__sync) row.__sync();
    }

    // 世界书列表：已经启用的那几行，在行尾贴上「已启用」
    let wiMarksBound = false;
    function paintWorldMarks() {
        const sel = document.getElementById('world_info');
        if (!sel || !sel.isConnected) return;
        const host = sel.parentElement;
        if (!host) return;
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        let box = document.getElementById('mf-wi-marks');
        if (!box || !box.isConnected) {
            box = document.createElement('div');
            box.id = 'mf-wi-marks';
            host.appendChild(box);
        }
        if (!wiMarksBound) {
            wiMarksBound = true;
            sel.addEventListener('scroll', paintWorldMarks);
            sel.addEventListener('change', () => setTimeout(paintWorldMarks, 60));
        }
        box.innerHTML = '';
        const base = sel.offsetTop;
        const scroll = sel.scrollTop;
        Array.from(sel.options).forEach((opt) => {
            if (!opt.selected || !opt.value) return;
            const rowTop = base + opt.offsetTop - scroll;
            if (rowTop < base - 2 || rowTop > base + sel.clientHeight) return;
            const tag = document.createElement('span');
            tag.textContent = '已启用';
            const h = opt.offsetHeight || 20;
            tag.style.top = Math.round(rowTop + (h - 18) / 2) + 'px';
            box.appendChild(tag);
        });
    }

    function localizeUi() {
        for (const [sel, text] of Object.entries(TEXT_MAP)) {            const el = document.querySelector(sel);
            if (el && el.textContent.trim() !== text) el.textContent = text;
        }

        // 每个模块各自 try：任何一个出错都不许拖住后面的（实时预览就在这串里）
        const steps = [translateExt, ensureCreateActions, ensureCreateRightCol, ensureAdvBack, paintWorldMarks,
            ensureWelcomeHead, ensureBgBack, ensureCharBarLabels, ensureCharBarLayout, ensureApiBack,
            ensurePageBackRows,
            ensureExtHead, ensureCreatePreview, ensureRenameRow, syncCreatePageFlag, ensureHomeFrost];
        for (const step of steps) {
            try { step(); } catch (err) { console.warn('[willbedark] step failed', step && step.name, err); }
        }

        // 面具的「创建」按钮：去掉左边的问号图标，只留文字，并改名为「新建面具」
        const createBtn = document.getElementById('create_dummy_persona');
        if (createBtn) {
            const icon = createBtn.querySelector('i');
            if (icon) icon.remove();
            const label = createBtn.querySelector('div');
            if (label && label.textContent.trim() !== '新建面具') label.textContent = '新建面具';
        }

        const diag = document.getElementById('mufy-diag');
        if (diag) {
            const mesCount = document.querySelectorAll('#chat .mes').length;
            const ballCount = document.querySelectorAll('#chat .mfy-ball').length;
            diag.textContent = `自检：消息 ${mesCount} 条 · 小球 ${ballCount} 个`;
        }
    }

    // 生成回复时：把酒馆原生「停止」按钮盖在发送键的位置；不在生成时它完全不存在
    let wbdStopRect = null;
    const STOP_PROPS = ['position', 'left', 'top', 'width', 'height', 'min-width', 'min-height',
        'max-width', 'max-height', 'box-sizing', 'line-height', 'margin', 'padding',
        'border-radius', 'z-index'];
    function setStopProp(stop, prop, val) {
        if (val === '') stop.style.removeProperty(prop);
        else stop.style.setProperty(prop, val, 'important');
    }
    function resetStopOverlay(stop) {
        STOP_PROPS.forEach((p) => stop.style.removeProperty(p));
    }
    // 聊天区的消息也要能跑 HTML：把卡片里那段 HTML 直接当页面渲染，而不是当文字show出来
    function rerunScripts(root) {
        root.querySelectorAll('script').forEach((old) => {
            const s = document.createElement('script');
            for (const a of Array.from(old.attributes)) s.setAttribute(a.name, a.value);
            s.textContent = old.textContent || '';
            old.replaceWith(s);
        });
    }
    function paintChatHtml() {
        const c = stCtx();
        if (!c || !Array.isArray(c.chat)) return;
        document.querySelectorAll('#chat .mes').forEach((el) => {
            const idx = Number(el.getAttribute('mesid'));
            if (!Number.isFinite(idx)) return;
            const m = c.chat[idx];
            if (!m || typeof m.mes !== 'string' || !m.mes) return;
            const src = prep(m.mes);
            if (!hasHtml(src)) return;
            const t = el.querySelector('.mes_text');
            if (!t) return;
            const sig = `${src.length}|${src.slice(0, 60)}`;
            if (el.dataset.wbdHtml === sig) return;
            t.innerHTML = breakify(src);
            rerunScripts(t);
            el.dataset.wbdHtml = sig;
            el.classList.add('mf-html-mes');
        });
    }

    function syncStopOverlay() {
        if (!document.body.classList.contains('mufy-mobile')) return;
        const send = document.getElementById('send_but');
        const stop = document.getElementById('mes_stop');
        if (!send || !stop) return;
        // 发送键始终占着位置（生成时只是 visibility:hidden），所以任何时候都能量到它的矩形
        const sr = send.getBoundingClientRect();
        if (sr.width > 4 && sr.height > 4) {
            wbdStopRect = { left: sr.left, top: sr.top, width: sr.width, height: sr.height };
        }
        // 酒馆自己在「开始生成」时给 #mes_stop 写 inline display:flex，
        // 「生成结束」时写 inline display:none —— 只看 inline 值，才不会被我们自己的样式表骗到。
        const inline = stop.style.display || '';
        const generating = inline !== '' && inline !== 'none';
        document.body.classList.toggle('mf-generating', generating);
        if (generating && wbdStopRect) {
            const r = wbdStopRect;
            const props = {
                position: 'fixed', left: `${r.left}px`, top: `${r.top}px`,
                width: `${r.width}px`, height: `${r.height}px`,
                'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
                'box-sizing': 'border-box', 'line-height': '1',
                margin: '0', padding: '0', 'border-radius': '50%', 'z-index': '61',
            };
            Object.keys(props).forEach((k) => setStopProp(stop, k, props[k]));
        } else {
            resetStopOverlay(stop);
        }
    }

    /* ---------- 「续写」搬进消息气泡的三个点里 ---------- */
    // 原生的 #mes_continue 按钮在发送栏里，被 v0.9.59 的发送栏白名单藏起来了；
    // 这里在最后一条 AI 消息上补一个同功能按钮，点它就等于点原生那个（隐藏元素照样能触发 click）。
    function injectContinueBtn() {
        const list = document.querySelectorAll('#chat .mes');
        if (!list.length) return;
        let lastAi = null;
        list.forEach((m) => { if (m.getAttribute('is_user') !== 'true') lastAi = m; });
        if (!lastAi) return;
        const host = lastAi.querySelector('.mes_buttons');
        if (!host) return;
        // 已经挂在最后一条 AI 消息上了就不用再动，避免每条消息频繁重建导致闪
        if (host.querySelector('.mfy-continue')
            && document.querySelectorAll('#chat .mfy-continue').length === 1) return;
        document.querySelectorAll('#chat .mfy-continue').forEach((n) => n.remove());
        const b = document.createElement('div');
        b.className = 'mes_button mfy-continue';
        b.title = '续写上一条消息';
        b.innerHTML = '<i class="fa-solid fa-arrow-right"></i>';
        host.appendChild(b);
    }

    /* ---------- HTML开场 / 窗口美化：都存在角色卡 data.extensions 里，只给人看，不进提示词、不占楼层 ---------- */
    const THEATER_KEY = 'willbedark_theater';
    const WINCSS_KEY = 'willbedark_window_css';

    function extOf(ch, key) {
        try {
            return (ch && ch.data && ch.data.extensions && ch.data.extensions[key]) || '';
        } catch {
            return '';
        }
    }

    /* ---------- 这两栏（窗口美化 / HTML开场）额外在浏览器里留一份副本 ----------
       酒馆保存角色时会重建编辑表单，我们挂在描述下面的输入框也跟着被重建，
       于是「刚打完还没保存」的内容会瞬间变成空，再保存就把空写回角色卡。
       所以输入时立刻在本地按头像记一份：读的时候服务器没有就用本地那份。 */
    const LOOK_LOCAL_KEY = 'wbd_char_look_v1';
    function lookAll() {
        const m = safeParse(localStorage.getItem(LOOK_LOCAL_KEY) || '{}');
        return (m && typeof m === 'object') ? m : {};
    }
    function lookOf(avatar) {
        if (!avatar) return {};
        const m = lookAll();
        return (m && m[avatar]) || {};
    }
    function lookSet(avatar, patch) {
        if (!avatar) return;
        const m = lookAll();
        m[avatar] = Object.assign({}, m[avatar] || {}, patch);
        try { localStorage.setItem(LOOK_LOCAL_KEY, JSON.stringify(m)); } catch { /* 忽略 */ }
    }
    // 输入框被重建时用这个记住「用户最后一次打进去的东西」
    let lookEls = { theater: null, wincss: null };
    let lookVal = { theater: null, wincss: null, avatar: '', name: '' };
    const lookSaveTo = { theater: null, wincss: null };

    // 单栏直推服务器：一停手就先存一次，别等到点保存时表单已经被酒馆重建
    async function pushLookField(key, value, avatar) {
        if (!avatar) return;
        try {
            const ext = {};
            ext[key === 'wincss' ? WINCSS_KEY : THEATER_KEY] = value || '';
            const r = await fetch('/api/characters/merge-attributes', {
                method: 'POST',
                headers: await wbdHeaders(),
                body: JSON.stringify({ avatar, data: { extensions: ext } }),
            });
            if (!r.ok) return;
            const c = stCtx();
            const hit = (c && Array.isArray(c.characters)) ? c.characters.find(x => x && x.avatar === avatar) : null;
            if (hit) {
                hit.data = hit.data || {};
                hit.data.extensions = hit.data.extensions || {};
                Object.assign(hit.data.extensions, ext);
            }
        } catch { /* 忽略 */ }
    }
    function nameTyped() {
        const nameEl = document.getElementById('character_name_pole');
        return nameEl && nameEl.value ? String(nameEl.value).trim() : '';
    }
    function editorAvatarNow() {
        const typed = nameTyped();
        const c = stCtx();
        if (typed && c && Array.isArray(c.characters)) {
            const hit = c.characters.find(x => x && x.name === typed);
            if (hit && hit.avatar) return hit.avatar;
        }
        return editAvatar() || '';
    }

    // 当前正在编辑的角色对象：先按名字匹配，再按头像匹配；新建的卡匹配不上就返回 null
    function editedCharacter() {
        const c = stCtx();
        if (!c || !Array.isArray(c.characters)) return null;
        const typed = nameTyped();
        if (typed) {
            const hit = c.characters.find(x => x && x.name === typed);
            if (hit) return hit;
        }
        const av = editAvatar();
        if (av) {
            const hit = c.characters.find(x => x && x.avatar === av);
            if (hit) return hit;
        }
        return null;
    }

    function theaterOf(ch) {
        return extOf(ch, THEATER_KEY);
    }

    function theaterByAvatar(avatar) {
        const c = stCtx();
        if (!c || !Array.isArray(c.characters) || !avatar) return lookOf(avatar).theater || '';
        const hit = c.characters.find(x => x && x.avatar === avatar);
        return theaterOf(hit) || lookOf(avatar).theater || '';
    }

    function theaterCurrent() {
        const c = stCtx();
        if (!c || !Array.isArray(c.characters)) return '';
        return theaterOf(c.characters[c.characterId]);
    }

    // 当前角色自己的「窗口美化」CSS
    function windowCssOf(ch) {
        return extOf(ch, WINCSS_KEY);
    }
    function windowCssByAvatar(avatar) {
        const c = stCtx();
        if (!c || !Array.isArray(c.characters) || !avatar) return lookOf(avatar).wincss || '';
        const hit = c.characters.find(x => x && x.avatar === avatar);
        return windowCssOf(hit) || lookOf(avatar).wincss || '';
    }
    function windowCssCurrent() {
        const c = stCtx();
        if (!c || !Array.isArray(c.characters)) return '';
        return windowCssOf(c.characters[c.characterId]);
    }

    // 编辑页：描述下面先「窗口美化」（CSS），再「HTML开场」
    function ensureTheaterField() {
        const host = document.getElementById('descriptionWrapper');
        if (!host) return;
        // 1) 窗口美化
        let win = document.getElementById('mf-wincss-wrap');
        if (!win || !win.isConnected) {
            win = document.createElement('div');
            win.id = 'mf-wincss-wrap';
            win.className = 'mf-theater-wrap flex-container flexFlowColumn flex1';
            win.innerHTML = '<div class="title_restorable"><div class="flex-container alignitemscenter">'
                + '<span class="mdhotkey_location">窗口美化</span>'
                + '</div></div>'
                + '<textarea id="mf_wincss_textarea" class="mdHotkeys" spellcheck="false" placeholder="写这个角色聊天窗口的 CSS：选择器同酒馆消息结构，例如 .mes_text { color:#fff }"></textarea>'
                + '<div class="mf-theater-note">只作用于这个角色的聊天窗口 · 不进提示词 · 下面实时预览同步生效</div>';
            host.appendChild(win);
        }
        // 2) HTML开场
        let wrap = document.getElementById('mf-theater-wrap');
        if (!wrap || !wrap.isConnected) {
            wrap = document.createElement('div');
            wrap.id = 'mf-theater-wrap';
            wrap.className = 'mf-theater-wrap flex-container flexFlowColumn flex1';
            wrap.innerHTML = '<div class="title_restorable"><div class="flex-container alignitemscenter">'
                + '<span class="mdhotkey_location">HTML开场</span>'
                + '</div></div>'
                + '<textarea id="mf_theater_textarea" class="mdHotkeys" placeholder="放只给玩家看的 HTML：不发给 AI、不算楼层，聊天时显示在开场白上方"></textarea>'
                + '<div class="mf-theater-note">只展示给玩家 · 不进提示词 · 不占楼层</div>';
            host.appendChild(wrap);
        }
        // 顺序必须是「窗口美化」在上、「HTML开场」在下
        if (win.nextElementSibling !== wrap) win.insertAdjacentElement('afterend', wrap);
        // 3) 局部正则入口（挂在开场白下面）：点开酒馆原生的「新建局部正则」编辑器，绑定当前卡
        let rwrap = document.getElementById('mf-regex-wrap');
        if (!rwrap || !rwrap.isConnected) {
            rwrap = document.createElement('div');
            rwrap.id = 'mf-regex-wrap';
            rwrap.className = 'mf-theater-wrap flex-container flexFlowColumn flex1';
            rwrap.innerHTML = '<div class="title_restorable"><div class="flex-container alignitemscenter">'
                + '<span class="mdhotkey_location">局部正则</span>'
                + '</div></div>'
                + '<button id="mf-regex-new-btn" type="button" class="menu_button mf-regex-btn">为当前角色卡建立正则</button>'
                + '<div class="mf-theater-note">只作用于当前角色卡 · 保存后出现在「扩展 → Regex」的局部正则列表里</div>';
            wrap.insertAdjacentElement('afterend', rwrap);
        }
        const regexBtn = rwrap.querySelector('#mf-regex-new-btn');
        if (regexBtn && regexBtn.dataset.mfBound !== '1') {
            regexBtn.dataset.mfBound = '1';
            regexBtn.addEventListener('click', () => {
                const ch = editedCharacter();
                if (!ch) { toastLite('请先保存角色，再为它建立局部正则'); return; }
                try { setCharacterId(ch); } catch { /* 兜底：拿不到就用当前活动角色 */ }
                const opener = document.getElementById('open_scoped_editor');
                if (!opener) { toastLite('没找到 Regex 入口，请先在扩展面板里打开 Regex'); return; }
                opener.click();
            });
        }
        const ta = wrap.querySelector('#mf_theater_textarea');
        const wta = win.querySelector('#mf_wincss_textarea');
        // 只有名字对得上已存在的角色才回填，避免新建页面串到上一张卡的内容
        const nameEl = document.getElementById('character_name_pole');
        const typed = nameEl && nameEl.value ? String(nameEl.value).trim() : '';
        let avatar = '';
        const c = stCtx();
        if (typed && c && Array.isArray(c.characters)) {
            const hit = c.characters.find(x => x && x.name === typed);
            if (hit) avatar = hit.avatar || '';
        }
        if (ta && wrap.dataset.for !== avatar) {
            wrap.dataset.for = avatar;
            ta.value = avatar ? theaterByAvatar(avatar) : '';
        }
        if (wta && win.dataset.for !== avatar) {
            win.dataset.for = avatar;
            wta.value = avatar ? windowCssByAvatar(avatar) : '';
        }
        // 打字就落本地副本（不必等保存按钮，也不怕表单被重建）
        const bindLook = (el, key) => {
            if (!el || el.dataset.mfLook === '1') return;
            el.dataset.mfLook = '1';
            const flush = () => {
                const av = editorAvatarNow();
                lookEls[key] = el;
                lookVal[key] = el.value;
                lookVal.avatar = av;
                lookVal.name = nameTyped();
                if (av) lookSet(av, { [key]: el.value });
                // 角色已存在（有头像文件）就先直接写一次服务器，别等保存按钮
                if (av) {
                    if (lookSaveTo[key + 'Push']) clearTimeout(lookSaveTo[key + 'Push']);
                    const v = el.value;
                    lookSaveTo[key + 'Push'] = setTimeout(() => pushLookField(key, v, av), 700);
                }
            };
            el.addEventListener('input', () => {
                const av = editorAvatarNow();
                lookEls[key] = el;
                lookVal[key] = el.value;
                lookVal.avatar = av;
                // 打字时不每次都写盘，停手 250ms 再落本地副本
                if (lookSaveTo[key]) clearTimeout(lookSaveTo[key]);
                lookSaveTo[key] = setTimeout(flush, 250);
            });
            el.addEventListener('blur', () => {
                if (lookSaveTo[key]) { clearTimeout(lookSaveTo[key]); lookSaveTo[key] = null; }
                flush();
            });
        };
        bindLook(wta, 'wincss');
        bindLook(ta, 'theater');
    }

    // 保存「窗口美化」+「HTML开场」到角色卡扩展字段（两者一次写完，避免两次请求）
    async function saveTheater() {
        const ta = document.getElementById('mf_theater_textarea');
        const wta = document.getElementById('mf_wincss_textarea');
        if (!ta && !wta) return;
        const nameEl = document.getElementById('character_name_pole');
        const typed = nameEl && nameEl.value ? String(nameEl.value).trim() : '';
        const resolve = () => {
            const c = stCtx();
            if (typed && c && Array.isArray(c.characters)) {
                const hit = c.characters.find(x => x && x.name === typed);
                if (hit && hit.avatar) return hit.avatar;
            }
            return editAvatar() || '';
        };
        const avNow = resolve();
        // 值从哪儿取：还是同一个输入框就用框里的；框被酒馆重建过，就用刚才记下的那份
        const pickVal = (el, key) => {
            if (el && el === lookEls[key]) return el.value;
            const memSame = (lookVal.avatar && lookVal.avatar === avNow)
                || (lookVal.name && typed && lookVal.name === typed);
            if (memSame && typeof lookVal[key] === 'string') return lookVal[key];
            if (el && el.isConnected) return el.value;
            const local = lookOf(avNow);
            if (typeof local[key] === 'string') return local[key];
            // 连框都没有（表单已被收走）：宁可保留服务器上的旧值，也不要写空
            return avNow ? (key === 'wincss' ? windowCssByAvatar(avNow) : theaterByAvatar(avNow)) : '';
        };
        const theVal = pickVal(ta, 'theater');
        const winVal = pickVal(wta, 'wincss');
        const post = async (avatar) => {
            try {
                const ext = {};
                ext[THEATER_KEY] = theVal || '';
                ext[WINCSS_KEY] = winVal || '';
                const r = await fetch('/api/characters/merge-attributes', {
                    method: 'POST',
                    headers: await wbdHeaders(),
                    body: JSON.stringify({
                        avatar,
                        data: { extensions: ext },
                    }),
                });
                if (!r.ok) return false;
                // 服务端已写盘，顺手把内存里的角色对象也更新，聊天页立刻能看到
                const c = stCtx();
                if (c && Array.isArray(c.characters)) {
                    const hit = c.characters.find(x => x && x.avatar === avatar);
                    if (hit) {
                        hit.data = hit.data || {};
                        hit.data.extensions = hit.data.extensions || {};
                        hit.data.extensions[THEATER_KEY] = theVal || '';
                        hit.data.extensions[WINCSS_KEY] = winVal || '';
                    }
                }
                // 本地副本同步成刚写进去的这份，读的时候两边一致
                lookSet(avatar, { theater: theVal || '', wincss: winVal || '' });
                return true;
            } catch {
                return false;
            }
        };
        // 新建时角色是刚写盘的，列表可能还没刷新，重试几次再放弃
        for (let i = 0; i < 4; i++) {
            const avatar = resolve();
            if (avatar && await post(avatar)) return;
            await new Promise(r => setTimeout(r, 700));
        }
    }

    // 聊天页：把「窗口美化」那段 CSS 灌进当前页面（只在这个角色聊天时存在）
    function syncWindowCss() {
        let st = document.getElementById('mf-wincss-live');
        // 角色卡「窗口美化」＝这个角色所有聊天窗口的默认美化。
        // 用当前聊天的角色头像取，避免 ctx.characterId 慢半拍时串到上一个角色。
        const ava = activeAvatarFile();
        const css = String(windowCssByAvatar(ava) || windowCssCurrent() || '').trim();
        const onChat = !document.body.classList.contains('mufy-welcome')
            && !document.body.classList.contains('mufy-chats-open')
            && !!document.querySelector('#chat .mes');
        if (!css || !onChat) {
            if (st) st.remove();
            return;
        }
        if (!st || !st.isConnected) {
            st = document.createElement('style');
            st.id = 'mf-wincss-live';
            // 必须排在「本聊天确认应用的那份」之前，否则窗口默认美化会盖掉单个聊天自己的设置
            const chatCss = document.getElementById(CHAT_CSS_ID);
            if (chatCss && chatCss.parentNode === document.head) document.head.insertBefore(st, chatCss);
            else document.head.appendChild(st);
        }
        if (st.textContent !== css) st.textContent = css;
    }

    // 聊天页：把这段 HTML 摆在第一条消息（开场白）前面，不作为楼层存在
    function renderTheaterInChat() {
        const chat = document.getElementById('chat');
        if (!chat) return;
        const html = prep(theaterCurrent());
        let box = document.getElementById('mf-theater-block');
        if (!html) {
            if (box) box.remove();
            return;
        }
        if (!box || !box.isConnected) {
            box = document.createElement('div');
            box.id = 'mf-theater-block';
            box.className = 'mf-theater-block';
            box.dataset.wbdHtml = '';
        }
        const sig = `${html.length}|${html.slice(0, 60)}`;
        if (chat.firstElementChild !== box) chat.insertBefore(box, chat.firstChild);
        if (box.dataset.wbdHtml !== sig) {
            box.innerHTML = html;
            rerunScripts(box);
            box.dataset.wbdHtml = sig;
        }
    }

    /* ---------- 进站收起世界书抽屉 ----------
       酒馆（RossAscends-mods.js 的 OpenNavPanels）会按上次「锁定打开」的状态，
       刷新后自己把世界书抽屉再摊开一次，看着就像世界书一直开着。
       这里每次进站主动收回去；用户自己点了世界书，就不再插手。 */
    let wiUserTouched = false;
    function bindWiTouchGuard() {
        if (document.body.dataset.wbdWiGuard) return;
        document.body.dataset.wbdWiGuard = '1';
        document.addEventListener('click', (e) => {
            // 只认真人点击。酒馆自己会用 $('#WIDrawerIcon').trigger('click') 把世界书重新摊开，
            // 那种合成点击 isTrusted=false，不能算成“用户要开世界书”。
            if (!e.isTrusted) return;
            const t = e.target;
            if (t && t.closest && t.closest('#WI-SP-button, #WIDrawerIcon, [data-ct="wi"], [data-mf-wi]')) {
                wiUserTouched = true;
            }
        }, true);
    }
    function closeWorldInfoOnBoot() {
        if (wiUserTouched) return;
        const holder = document.getElementById('WI-SP-button');
        if (!holder) return;
        const content = holder.querySelector('.drawer-content');
        if (!content) return;
        if (content.classList.contains('pinnedOpen')) content.classList.remove('pinnedOpen');
        const icon = holder.querySelector('#WIDrawerIcon');
        if (icon) icon.classList.remove('drawerPinnedOpen');
        if (!content.classList.contains('openDrawer')) return;
        try { setDrawerOpen(holder, false); } catch { /* 忽略 */ }
    }

    /* ================= v0.9.58：最近会话即时刷新 + 聊天管理弹窗改版 ================= */

    function currentChatId() {
        try {
            const c = stCtx();
            return (c && c.getCurrentChatId && c.getCurrentChatId()) || '';
        } catch { return ''; }
    }

    // 任何「增删聊天」之后都要把 20 秒缓存作废，否则列表还是老样子
    function dropChatsCache() { chatsCacheAt = 0; }

    async function refreshChatsPageNow(removeFile) {
        dropChatsCache();
        if (removeFile && Array.isArray(chatsCache)) {
            chatsCache = chatsCache.filter(c => normChatFile(c.file_id || c.file_name || '') !== normChatFile(removeFile));
            drawChatsPage(chatsCache);
        }
        const page = document.getElementById(CHATS_ID);
        if (!page || !page.classList.contains('on')) return;
        const arr = await fetchAllChats(true);
        drawChatsPage(arr);
    }

    // 删除聊天存档：接口一成功就把它从「最近会话」里摘掉；
    // 删的是当前正在聊的那一份，就自动退回最近会话页，并且列表里也没有它
    let wbdFetchHooked = false;
    function hookChatDelete() {
        if (wbdFetchHooked) return;
        wbdFetchHooked = true;
        const orig = window.fetch.bind(window);
        window.fetch = function (input, init) {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const promise = orig(input, init);
            if (!/\/api\/(chats|groups)\/(delete|deletechat)/i.test(url)) return promise;
            let body = {};
            try { body = JSON.parse((init && init.body) || '{}'); } catch { body = {}; }
            const target = body.chatfile || body.file_name || body.chat_name || '';
            const wasCurrent = !!target && normChatFile(target) === normChatFile(currentChatId());
            promise.then((res) => {
                if (!res || !res.ok) return;
                refreshChatsPageNow(target);
                if (wasCurrent) {
                    setTimeout(() => {
                        openChatsPage();
                        setNavActive('chats');
                        hideTopBarBriefly(1500);
                    }, 320);
                }
            }).catch(() => { });
            return promise;
        };
    }

    // ---- 聊天管理弹窗（聊天记录 / 备份 / 批量删除） ----
    const CM_HEAD = '[name="selectChatPopupHeader"]';
    function cmPopupVisible() {
        const p = document.getElementById('shadow_select_chat_popup');
        if (!p) return false;
        const cs = getComputedStyle(p);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && p.offsetHeight > 0;
    }
    // 酒馆自己的「备份」按钮是插在搜索框前面的那颗（图标 fa-box-open），没有 id
    function backupButton() {
        const search = document.getElementById('select_chat_search');
        if (!search) return null;
        const b = search.previousElementSibling;
        return (b && b.tagName === 'BUTTON' && b.querySelector('i.fa-box-open')) ? b : null;
    }
    function backupListOpen() {
        const l = document.querySelector('.chatBackupsList');
        return (l && l.classList.contains('open') && getComputedStyle(l).display !== 'none') ? l : null;
    }
    function ensureBatchBtn(after, on) {
        let btn = document.getElementById('mf-cm-batch');
        if (!on) { if (btn) btn.remove(); return null; }
        if (!btn) {
            btn = document.createElement('button');
            btn.id = 'mf-cm-batch';
            btn.className = 'menu_button menu_button_icon';
            btn.innerHTML = '<i class="fa-solid fa-trash-can"></i><span>批量删除</span>';
            btn.addEventListener('click', (e) => { e.stopPropagation(); deleteSelectedBackups(); });
        }
        if (after && after.nextElementSibling !== btn) after.insertAdjacentElement('afterend', btn);
        return btn;
    }

    async function deleteSelectedBackups() {
        const list = backupListOpen();
        if (!list) return;
        const names = Array.from(list.querySelectorAll('.chatBackupsListItem'))
            .filter(li => { const c = li.querySelector('.mf-bk-chk input'); return c && c.checked; })
            .map(li => { const n = li.querySelector('.chatBackupsListItemName'); return n ? n.textContent.trim() : ''; })
            .filter(Boolean);
        if (!names.length) { toastLite('先在左边勾选要删的备份'); return; }
        if (!window.confirm('删除选中的 ' + names.length + ' 个聊天备份？删掉就找不回来了。')) return;
        const headers = await wbdHeaders();
        let ok = 0;
        for (const n of names) {
            try {
                const r = await fetch('/api/backups/chat/delete', { method: 'POST', headers, body: JSON.stringify({ name: n }) });
                if (r.ok) ok++;
            } catch { /* 单个失败不影响其它 */ }
        }
        // 列表是酒馆自己拉的：关一次再开一次就等于刷新
        const bk = backupButton();
        if (bk) {
            bk.click();
            setTimeout(() => { const b2 = backupButton(); if (b2) b2.click(); }, 280);
        }
        if (ok) toastLite('已删除 ' + ok + ' 个备份');
    }

    function toastLite(msg) {
        try {
            if (window.toastr) { window.toastr.info(msg); return; }
        } catch { /* 忽略 */ }
        console.log('[willbedark 工作台] ' + msg);
    }

    // 弹窗打开时才做：标题独占一排、按钮整体下移一排、备份展开时出批量删除和勾选框
    function syncChatManagerChrome() {
        if (!cmPopupVisible()) {
            ensureBatchBtn(null, false);
            return;
        }
        const head = document.querySelector(CM_HEAD);
        if (head) {
            head.classList.add('mf-cm-2row');
            if (!document.getElementById('mf-cm-break')) {
                const brk = document.createElement('div');
                brk.id = 'mf-cm-break';
                head.appendChild(brk);
            }
        }
        // 新聊天：酒馆写完存档后把最近会话列表刷一遍
        const nb = document.getElementById('newChatFromManageScreenButton');
        if (nb && nb.dataset.mfBound !== '1') {
            nb.dataset.mfBound = '1';
            nb.addEventListener('click', () => {
                dropChatsCache();
                setTimeout(() => { dropChatsCache(); refreshChatsPageNow(); }, 700);
                setTimeout(() => { refreshChatsPageNow(); }, 1800);
            });
        }
        const bk = backupButton();
        if (bk) bk.id = 'mf-cm-backup';
        const list = backupListOpen();
        ensureBatchBtn(bk, !!list);
        if (!list) return;
        Array.from(list.querySelectorAll('.chatBackupsListItem')).forEach((li) => {
            if (li.dataset.mfChk === '1') return;
            li.dataset.mfChk = '1';
            const lab = document.createElement('label');
            lab.className = 'mf-bk-chk';
            lab.innerHTML = '<input type="checkbox">';
            li.insertBefore(lab, li.firstChild);
        });
    }

    function boot() {
        // 万一上次被打断停在遮罩态，进页先解除，绝不让角色面板整块消失
        document.body.classList.remove('mf-creating');
        document.body.classList.remove('mf-dock-open');
        // 刚在出厂态里勾选复苏：这是一次冷启动，把上一轮的页面状态清干净，免得像卡死
        try {
            if (sessionStorage.getItem('wbd_fresh') === '1') {
                sessionStorage.removeItem('wbd_fresh');
                ['mufy-page', 'mufy-tab-create', 'mufy-tab-chat', 'mufy-tab-msg', 'mufy-welcome', 'mf-creating', 'mf-at-create', 'mf-dock-open']
                    .forEach(c => document.body.classList.remove(c));
                const p = document.getElementById('mufy-panel');
                if (p) p.classList.remove('on', 'open', 'mf-open');
            }
        } catch { /* 忽略 */ }
        // v0.9.9：面板里第二排的三个勾选撤掉了，这三项固定开启
        state.skin = true;
        state.layout = true;
        state.side = true;
        state.msgActions = true;
        state.tempBubble = true;
        save();
        buildFab();
        buildSettings();
        attach();
        syncScope();
        syncSkin();
        syncLayout();
        syncMsgActions();
        guardWorldSave();
        bindPersonaList();
        watchMessages();
        localizeUi();
        setInterval(localizeUi, 2000);
        if (state.open) openPanel();
        syncChatCss();
        setTimeout(ensureHomeMore, 400);
        setTimeout(ensureHomeBackgroundBtn, 500);
        // 欢迎页那排按钮是异步渲染出来的，400ms 时可能还没有锚点。
        // 前 15 秒用 300ms 快轮询补上（两个函数都有 id 守卫，插过就直接返回），之后交给 2.5s 那轮。
        let wbdFastTries = 0;
        const wbdFastTimer = setInterval(() => {
            wbdFastTries++;
            if (state.layout) { ensureHomeMore(); ensureHomeBackgroundBtn(); }
            if (wbdFastTries > 50) clearInterval(wbdFastTimer);
        }, 300);
        // 世界书抽屉：酒馆会按「锁定打开」的旧状态自动摊开，进站后盯着收回
        bindWiTouchGuard();
        closeWorldInfoOnBoot();
        let wiTries = 0;
        const wiTimer = setInterval(() => {
            wiTries++;
            closeWorldInfoOnBoot();
            if (wiUserTouched || wiTries > 30) clearInterval(wiTimer);
        }, 500);
        // 版式模式下：资料栏随角色/会话变化刷新，图标栏高亮跟着抽屉状态
        setInterval(() => {
            if (!state.layout) return;
            syncRailActive();
            fillRail();
        }, 1500);
        setInterval(() => {
            if (!state.layout) return;
            refreshProfile();
            refreshMobileBar();
            ensureHomeMore();
            ensureHomeBackgroundBtn();
            syncBackground();
            syncChatBg();
            syncChatCss(); // 兜底：进站就落在聊天里时，确保这份聊天的美化被挂上
            arrangeMsgMeta(); // 楼层号跟着时间走（无头像美化时）
            ensureGridAvatars();
            if (document.body.classList.contains('mufy-mobile')) syncBnav();
        }, 2500);
        // 刷新后默认回到主页面：别停在上次那个「新建角色」页。
        // 但如果刷新后用户自己已经点了 +，就不要再把他弹回去。
        let wbdUserActed = false;
        const wbdMarkActed = () => { wbdUserActed = true; };
        document.addEventListener('pointerdown', wbdMarkActed, { once: true, capture: true });
        document.addEventListener('keydown', wbdMarkActed, { once: true, capture: true });
        setTimeout(() => {
            if (wbdUserActed) return;
            const blk = document.getElementById('rm_ch_create_block');
            const shown = blk && blk.offsetParent !== null && getComputedStyle(blk).display !== 'none';
            if (shown) {
                const back = document.getElementById('rm_button_back');
                if (back) back.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                endCreateTransition();
            }
            if (document.body.classList.contains('mufy-mobile') && state.layout) setNavActive('home');
        }, 1000);
        // 切到网格、翻页、刷新角色列表时立刻换图，别等下一轮
        const wbdCharBlock = document.getElementById('rm_print_characters_block');
        if (wbdCharBlock && !wbdCharBlock.dataset.wbdHdWatch) {
            wbdCharBlock.dataset.wbdHdWatch = '1';
            new MutationObserver(() => ensureGridAvatars())
                .observe(wbdCharBlock, { childList: true });
        }
        ensureGridAvatars();
        // 弹窗开/关要立刻反映到底部导航上，别等 2.5 秒那一轮
        setInterval(syncModalState, 400);
        // 生成中：停止键顶上发送键的位置
        setInterval(syncStopOverlay, 250);
        // 聊天列表的增删要即时反映到「最近会话」上
        hookChatDelete();
        document.addEventListener('click', (e) => {
            const t = e.target;
            if (!t || typeof t.closest !== 'function') return;
            if (!t.closest('#option_start_new_chat')) return;
            dropChatsCache();
            setTimeout(() => { dropChatsCache(); refreshChatsPageNow(); }, 700);
            setTimeout(() => { refreshChatsPageNow(); }, 1800);
        }, true);
        // 聊天管理弹窗：两排布局 + 备份批量删除
        setInterval(syncChatManagerChrome, 600);
        // 聊天页背景：换角色 / 进出聊天页要立刻跟上
        setInterval(syncChatBg, 1200);
        // 聊天消息里的 HTML 要真的渲染出来，而不是显示成源码
        paintChatHtml();
        setInterval(paintChatHtml, 600);
        const wbdChat = document.getElementById('chat');
        if (wbdChat && !wbdChat.dataset.wbdHtmlWatch) {
            wbdChat.dataset.wbdHtmlWatch = '1';
            new MutationObserver(() => paintChatHtml())
                .observe(wbdChat, { childList: true, subtree: true });
        }
        // HTML开场：编辑页挂字段、聊天页挂在开场白上方；窗口美化：聊天页实时生效
        renderTheaterInChat();
        syncWindowCss();
        setInterval(renderTheaterInChat, 800);
        setInterval(syncWindowCss, 800);
        setInterval(ensureTheaterField, 600);
        // 换了聊天 / 换了角色，就把那一份自己的预览面板状态取出来
        setInterval(syncScope, 700);
        let rt = null;
        window.addEventListener('resize', () => {
            clearTimeout(rt);
            rt = setTimeout(syncMobile, 180);
        });
        bindTempEvents();
        setInterval(() => {
            if (!state.msgActions) return;
            if (document.querySelectorAll('#chat .mes').length !== document.querySelectorAll('#chat .mfy-ball').length) addBalls();
        }, 2000);
        setInterval(injectContinueBtn, 1200);
        console.log('[willbedark 工作台] 已加载');
    }

    /* ================= 数据同步：导出当前本地数据 / 导入合并至本地数据 ================= */
    // 只走酒馆自带 HTTP 接口，因此导出的是「角色卡（含 HTML开场 / 窗口美化）、聊天记录、世界书、背景图」。
    // 导入一律只增不改：同名角色保留本地那份，同名聊天/世界书/背景自动加「(同步 时间)」后缀。

    const SYNC_CRC = (() => {
        const t = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            t[i] = c >>> 0;
        }
        return t;
    })();

    function crc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = SYNC_CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }

    // 自己搓一个 store（不压缩）模式的 zip，避免依赖任何外部库、离线也能用
    function buildZip(files) {
        const enc = new TextEncoder();
        const parts = [];
        const central = [];
        let offset = 0;
        for (const f of files) {
            const name = enc.encode(f.path);
            const data = f.bytes;
            const crc = crc32(data);
            const lh = new Uint8Array(30 + name.length);
            const d1 = new DataView(lh.buffer);
            d1.setUint32(0, 0x04034b50, true); d1.setUint16(4, 20, true); d1.setUint16(6, 0x0800, true);
            d1.setUint16(8, 0, true); d1.setUint16(10, 0x21, true); d1.setUint16(12, 0, true);
            d1.setUint32(14, crc, true); d1.setUint32(18, data.length, true); d1.setUint32(22, data.length, true);
            d1.setUint16(26, name.length, true); d1.setUint16(28, 0, true);
            lh.set(name, 30);
            parts.push(lh, data);

            const cd = new Uint8Array(46 + name.length);
            const d2 = new DataView(cd.buffer);
            d2.setUint32(0, 0x02014b50, true); d2.setUint16(4, 20, true); d2.setUint16(6, 20, true);
            d2.setUint16(8, 0x0800, true); d2.setUint16(10, 0, true); d2.setUint16(12, 0x21, true); d2.setUint16(14, 0, true);
            d2.setUint32(16, crc, true); d2.setUint32(20, data.length, true); d2.setUint32(24, data.length, true);
            d2.setUint16(28, name.length, true); d2.setUint16(30, 0, true); d2.setUint16(32, 0, true);
            d2.setUint16(34, 0, true); d2.setUint16(36, 0, true); d2.setUint32(38, 0, true);
            d2.setUint32(42, offset, true);
            cd.set(name, 46);
            central.push(cd);

            offset += lh.length + data.length;
        }
        const cdSize = central.reduce((a, b) => a + b.length, 0);
        const eocd = new Uint8Array(22);
        const d3 = new DataView(eocd.buffer);
        d3.setUint32(0, 0x06054b50, true);
        d3.setUint16(8, files.length, true); d3.setUint16(10, files.length, true);
        d3.setUint32(12, cdSize, true); d3.setUint32(16, offset, true);
        return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
    }

    async function inflateRaw(bytes) {
        if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 deflate');
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    async function readZip(buffer) {
        const u8 = new Uint8Array(buffer);
        const dv = new DataView(buffer);
        let eocd = -1;
        for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) {
            if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error('这不是一个有效的 zip 文件');
        const count = dv.getUint16(eocd + 10, true);
        let p = dv.getUint32(eocd + 16, true);
        const out = [];
        const dec = new TextDecoder('utf-8');
        for (let i = 0; i < count; i++) {
            if (dv.getUint32(p, true) !== 0x02014b50) break;
            const method = dv.getUint16(p + 10, true);
            const compSize = dv.getUint32(p + 20, true);
            const nameLen = dv.getUint16(p + 28, true);
            const extraLen = dv.getUint16(p + 30, true);
            const cmtLen = dv.getUint16(p + 32, true);
            const lho = dv.getUint32(p + 42, true);
            const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
            const lNameLen = dv.getUint16(lho + 26, true);
            const lExtraLen = dv.getUint16(lho + 28, true);
            const start = lho + 30 + lNameLen + lExtraLen;
            const raw = u8.subarray(start, start + compSize);
            let bytes = raw;
            if (method === 8) bytes = await inflateRaw(raw);
            else if (method !== 0) throw new Error('不支持的压缩方式：' + method);
            if (name && !name.endsWith('/')) out.push({ path: name, bytes });
            p += 46 + nameLen + extraLen + cmtLen;
        }
        return out;
    }

    async function syncApi(path, body) {
        const headers = await wbdHeaders();
        const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body || {}) });
        if (!res.ok) throw new Error(path + ' → HTTP ' + res.status);
        return res.json();
    }

    // 上传类接口：酒馆全局 multer 只收字段名 avatar，且 Content-Type 必须交给浏览器自己带 boundary
    async function syncUpload(path, bytes, filename, extra) {
        const base = await wbdHeaders();
        const headers = {};
        Object.keys(base || {}).forEach((k) => { if (!/^content-type$/i.test(k)) headers[k] = base[k]; });
        const fd = new FormData();
        fd.append('avatar', new Blob([bytes]), filename);
        Object.keys(extra || {}).forEach((k) => fd.append(k, extra[k]));
        const res = await fetch(path, { method: 'POST', headers, body: fd });
        if (!res.ok) throw new Error(path + ' → HTTP ' + res.status);
        return res;
    }

    async function fetchBytes(url) {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(url + ' → HTTP ' + res.status);
        return new Uint8Array(await res.arrayBuffer());
    }

    function syncStamp() {
        const d = new Date();
        const p = (n) => String(n).padStart(2, '0');
        return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
    }

    async function collectExport(report) {
        const enc = new TextEncoder();
        const files = [];
        const counts = { chars: 0, chats: 0, worlds: 0, backgrounds: 0, failed: 0 };

        const chars = await syncApi('/api/characters/all', {});
        for (let i = 0; i < chars.length; i++) {
            const c = chars[i];
            report(`导出角色卡 ${i + 1}/${chars.length}：${c.name}`);
            try {
                const png = await fetchBytes('/characters/' + encodeURIComponent(c.avatar));
                files.push({ path: 'characters/' + c.avatar, bytes: png });
                counts.chars++;
            } catch (e) { counts.failed++; }

            let chats = [];
            try { chats = await syncApi('/api/characters/chats', { avatar_url: c.avatar }); } catch { /* 忽略 */ }
            for (const ch of chats) {
                const base = String(ch.file_name).replace(/\.jsonl$/i, '');
                try {
                    const msgs = await syncApi('/api/chats/get', { avatar_url: c.avatar, file_name: base, ch_name: c.name });
                    if (!Array.isArray(msgs) || !msgs.length) continue;
                    const text = msgs.map((m) => JSON.stringify(m)).join('\n') + '\n';
                    files.push({ path: `chats/${String(c.avatar).replace(/\.png$/i, '')}/${base}.jsonl`, bytes: enc.encode(text) });
                    counts.chats++;
                } catch { counts.failed++; }
            }
        }

        let worlds = [];
        try { worlds = await syncApi('/api/worldinfo/list', {}); } catch { /* 忽略 */ }
        for (const w of worlds || []) {
            report(`导出世界书：${w.name}`);
            try {
                const data = await syncApi('/api/worldinfo/get', { name: w.file_id });
                files.push({ path: `worlds/${w.file_id}.json`, bytes: enc.encode(JSON.stringify(data, null, 2)) });
                counts.worlds++;
            } catch { counts.failed++; }
        }

        let bg = {};
        try { bg = await syncApi('/api/backgrounds/all', {}); } catch { /* 忽略 */ }
        for (const im of (bg.images || [])) {
            if (/^__/.test(im.filename)) continue;   // 跳过酒馆内置的 __transparent.png 等
            try {
                files.push({ path: 'backgrounds/' + im.filename, bytes: await fetchBytes('/backgrounds/' + encodeURIComponent(im.filename)) });
                counts.backgrounds++;
            } catch { counts.failed++; }
        }

        files.push({
            path: 'manifest.json',
            bytes: enc.encode(JSON.stringify({ app: 'willbedark 工作台', build: BUILD_TAG, exportedAt: new Date().toISOString(), counts }, null, 2)),
        });
        return { blob: buildZip(files), counts };
    }

    async function mergeImport(file, report) {
        const entries = await readZip(await file.arrayBuffer());
        const dec = new TextDecoder('utf-8');
        const stamp = syncStamp();
        const stat = { chars: 0, charsKept: 0, chats: 0, chatsRenamed: 0, worlds: 0, worldsRenamed: 0, backgrounds: 0, backgroundsRenamed: 0, failed: [] };

        // 1) 角色卡：本地已有同名头像就跳过（保留本地那份），否则导入并记录新头像名
        const chars = await syncApi('/api/characters/all', {});
        const localByBase = new Map(chars.map((c) => [String(c.avatar).replace(/\.png$/i, ''), c.avatar]));
        const avatarMap = new Map();
        const charEntries = entries.filter((e) => e.path.startsWith('characters/') && /\.(png|json)$/i.test(e.path));
        for (let i = 0; i < charEntries.length; i++) {
            const e = charEntries[i];
            const base = e.path.slice('characters/'.length).replace(/\.(png|json)$/i, '');
            report(`合并角色卡 ${i + 1}/${charEntries.length}：${base}`);
            if (localByBase.has(base)) { avatarMap.set(base, localByBase.get(base)); stat.charsKept++; continue; }
            try {
                const res = await syncUpload('/api/characters/import', e.bytes, base + '.png', { file_type: 'png' });
                const j = await res.json();
                if (j && j.file_name) { avatarMap.set(base, j.file_name); localByBase.set(base, j.file_name); stat.chars++; }
                else stat.failed.push('角色 ' + base + '：导入被服务端拒绝');
            } catch (err) { stat.failed.push('角色 ' + base + '：' + err.message); }
        }

        // 2) 聊天记录：同名就加「(同步 时间)」，绝不覆盖
        const chatEntries = entries.filter((e) => e.path.startsWith('chats/'));
        for (let i = 0; i < chatEntries.length; i++) {
            const e = chatEntries[i];
            const seg = e.path.split('/');
            if (seg.length < 3) continue;
            const srcAvatar = seg[1];
            const fileName = seg[seg.length - 1].replace(/\.jsonl$/i, '');
            const avatar = avatarMap.get(srcAvatar) || localByBase.get(srcAvatar) || srcAvatar + '.png';
            report(`合并聊天记录 ${i + 1}/${chatEntries.length}：${fileName}`);
            let msgs = [];
            try {
                msgs = dec.decode(e.bytes).split('\n').map((s) => s.trim()).filter(Boolean).map((s) => JSON.parse(s));
            } catch { stat.failed.push('聊天 ' + e.path + '：解析失败'); continue; }
            if (!msgs.length) continue;
            let existing = [];
            try { existing = (await syncApi('/api/characters/chats', { avatar_url: avatar })).map((x) => String(x.file_name).replace(/\.jsonl$/i, '')); } catch { /* 忽略 */ }
            let target = fileName;
            if (existing.includes(target)) { target = `${fileName} (同步 ${stamp})`; stat.chatsRenamed++; }
            try {
                await syncApi('/api/chats/save', { avatar_url: avatar, file_name: target, chat: msgs, force: false });
                stat.chats++;
            } catch (err) { stat.failed.push('聊天 ' + e.path + '：' + err.message); }
        }

        // 3) 世界书：同名加后缀
        let worldList = [];
        try { worldList = await syncApi('/api/worldinfo/list', {}); } catch { /* 忽略 */ }
        const worldNames = new Set((worldList || []).map((w) => w.file_id));
        const worldEntries = entries.filter((e) => e.path.startsWith('worlds/'));
        for (let i = 0; i < worldEntries.length; i++) {
            const e = worldEntries[i];
            const base = e.path.slice('worlds/'.length).replace(/\.json$/i, '');
            report(`合并世界书 ${i + 1}/${worldEntries.length}：${base}`);
            let target = base;
            if (worldNames.has(target)) { target = `${base} (同步 ${stamp})`; stat.worldsRenamed++; }
            try {
                await syncUpload('/api/worldinfo/import', e.bytes, target + '.json');
                worldNames.add(target);
                stat.worlds++;
            } catch (err) { stat.failed.push('世界书 ' + base + '：' + err.message); }
        }

        // 4) 背景图：同名加后缀
        let bgList = {};
        try { bgList = await syncApi('/api/backgrounds/all', {}); } catch { /* 忽略 */ }
        const bgNames = new Set((bgList.images || []).map((b) => b.filename));
        const bgEntries = entries.filter((e) => e.path.startsWith('backgrounds/'));
        for (let i = 0; i < bgEntries.length; i++) {
            const e = bgEntries[i];
            const base = e.path.slice('backgrounds/'.length);
            if (!base || base.endsWith('/') || /^__/.test(base)) continue;
            report(`合并背景图 ${i + 1}/${bgEntries.length}：${base}`);
            let target = base;
            if (bgNames.has(target)) {
                const dot = base.lastIndexOf('.');
                target = dot > 0 ? base.slice(0, dot) + ` (同步 ${stamp})` + base.slice(dot) : base + ` (同步 ${stamp})`;
                stat.backgroundsRenamed++;
            }
            try {
                await syncUpload('/api/backgrounds/upload', e.bytes, target);
                bgNames.add(target);
                stat.backgrounds++;
            } catch (err) { stat.failed.push('背景 ' + base + '：' + err.message); }
        }

        return stat;
    }

    function syncSetStatus(text, color) {
        const el = document.getElementById('mufy-sync-status');
        if (!el) return;
        el.textContent = text;
        el.style.color = color || '';
    }

    let syncBusy = false;

    async function runSyncExport() {
        if (syncBusy) return;
        syncBusy = true;
        try {
            syncSetStatus('正在收集数据…');
            const { blob, counts } = await collectExport((msg) => syncSetStatus(msg));
            const d = new Date();
            const p = (n) => String(n).padStart(2, '0');
            const name = `willbedark数据-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.zip`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 8000);
            syncSetStatus(`导出完成：角色 ${counts.chars}、聊天 ${counts.chats}、世界书 ${counts.worlds}、背景 ${counts.backgrounds}${counts.failed ? '，失败 ' + counts.failed : ''}。文件已开始下载。`, '#7be3a1');
        } catch (e) {
            console.error('[willbedark 工作台] 导出失败', e);
            syncSetStatus('导出失败：' + e.message, '#ff8f8f');
        } finally {
            syncBusy = false;
        }
    }

    async function runSyncImport(file) {
        if (syncBusy) return;
        if (!window.confirm('把这分数据包合并进当前酒馆？只新增不覆盖：本地已有的同名角色会保留本地版本，同名聊天/世界书/背景会自动加「(同步 时间)」后缀。')) return;
        syncBusy = true;
        try {
            syncSetStatus('正在读取数据包…');
            const st = await mergeImport(file, (msg) => syncSetStatus(msg));
            const msg = `合并完成：新角色 ${st.chars}（已存在跳过 ${st.charsKept}）、聊天 ${st.chats}（改名 ${st.chatsRenamed}）、世界书 ${st.worlds}（改名 ${st.worldsRenamed}）、背景 ${st.backgrounds}（改名 ${st.backgroundsRenamed}）`
                + (st.failed.length ? `；失败 ${st.failed.length} 项：${st.failed.slice(0, 3).join(' / ')}` : '');
            syncSetStatus(msg, st.failed.length ? '#ffd479' : '#7be3a1');
            console.log('[willbedark 工作台] 导入结果', st);
            syncSetStatus(msg + '（刷新页面后可见）', st.failed.length ? '#ffd479' : '#7be3a1');
        } catch (e) {
            console.error('[willbedark 工作台] 导入失败', e);
            syncSetStatus('导入失败：' + e.message, '#ff8f8f');
        } finally {
            syncBusy = false;
        }
    }

    // 恢复出厂设置后，扩展只保留设置面板（好让你能再开回来），其余一律不跑
    const OFF_KEY = 'wbd_off';
    if (localStorage.getItem(OFF_KEY) === '1') {
        // 皮肤样式表在酒馆是独立加载的，只要它还在，原生控件就可能被残留规则影响。
        // 酒馆可能在我们就绪之后才把 style.css 插进 head，所以这里既反复摘，也盯着 head 摘。
        const killCss = () => { try { disableOwnStyles(); } catch { /* 忽略 */ } };
        killCss();
        [200, 600, 1500, 3000, 6000].forEach(t => setTimeout(killCss, t));
        try {
            new MutationObserver(killCss).observe(document.head, { childList: true, subtree: true });
        } catch { /* 忽略 */ }
        // body 上万一还有我们留下的类名/变量，一并清掉，保证原生界面零干扰
        try {
            const keep = document.body.className.split(/\s+/).filter((c) => c && !/^(mufy|mf[-_])/i.test(c));
            if (keep.join(' ') !== document.body.className) document.body.className = keep.join(' ');
            ['--mfy-char-bg', '--mfy-accent', '--mfy-side', '--mfy-rail'].forEach(v => document.body.style.removeProperty(v));
        } catch { /* 忽略 */ }
        let t2 = 0;
        const w2 = setInterval(() => {
            t2++;
            if (document.getElementById('extensions_settings2') || document.getElementById('extensions_settings') || t2 > 200) {
                clearInterval(w2);
                try { buildSettings(); } catch (e) { console.warn('[willbedark 工作台] 设置面板挂载失败', e); }
                // 停用态下预览面板本来就不存在，把这个按钮摘掉免得点了没反应
                try {
                    const blk = document.getElementById('mufy-settings-block');
                    blk?.querySelector('[data-mufy-act="open"]')?.remove();
                } catch { /* 忽略 */ }
                console.log('[willbedark 工作台] 已按出厂设置停用，仅保留设置面板');
            }
        }, 150);
        return;
    }

    let tries = 0;
    const wait = setInterval(() => {
        tries++;
        if (document.getElementById('right-nav-panel') || tries > 200) {
            clearInterval(wait);
            try {
                boot();
            } catch (e) {
                // 启动阶段任何异常都不要把用户卡在半个界面上：直接退回出厂态
                console.error('[willbedark 工作台] 启动出错，已自动停用：', e);
                try { stripOwnDom(); disableOwnStyles(); } catch { /* 忽略 */ }
                try { localStorage.setItem('wbd_off', '1'); } catch { /* 忽略 */ }
            }
        }
    }, 150);
})();

