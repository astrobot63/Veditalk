const STORAGE_KEY = 'veditalk-chats-v1';
const messagesEl = document.querySelector('#messages');
const welcomeEl = document.querySelector('#welcome');
const form = document.querySelector('#chatForm');
const input = document.querySelector('#promptInput');
const sendButton = document.querySelector('#sendButton');
const historyList = document.querySelector('#historyList');
const statusEl = document.querySelector('#connectionStatus');
const sidebar = document.querySelector('#sidebar');
const THEME_KEY = 'veditalk-theme';
const PREFS_KEY = 'veditalk-preferences';
const CHAT_API_URL = 'https://veditalk-ai.qabunayla.workers.dev/api/chat';
let chats = readChats();
let currentChatId = null;
let busy = false;
let activeRequest = null;
let thinkingMotionTimer = null;
let thinkingMotionIndex = 0;
let preferences = readPreferences();

function readPreferences() {
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { style: saved.style || 'professional', customStyle: saved.customStyle || '', emojis: saved.emojis || 'medium' };
  } catch { return { style: 'professional', customStyle: '', emojis: 'medium' }; }
}
function savePreferences() { localStorage.setItem(PREFS_KEY, JSON.stringify(preferences)); }

function readChats() {
  try { const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); return Array.isArray(value) ? value : []; }
  catch { return []; }
}
function saveChats() { localStorage.setItem(STORAGE_KEY, JSON.stringify(chats)); }
function makeId() { return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`; }
function currentChat() { return chats.find(chat => chat.id === currentChatId); }
function renderHistory() {
  historyList.replaceChildren();
  if (!chats.length) {
    const empty = document.createElement('div'); empty.className = 'empty-history'; empty.textContent = 'Your conversations will appear here.'; historyList.append(empty); return;
  }
  let repairedTitle = false;
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (isGenericChatTitle(chat.title) && chat.messages?.some(message => message.role === 'user')) {
      chat.title = fallbackChatTitle(chat);
      chat.titleGenerated = false;
      chat.titleGenerating = false;
      chat.titleNeedsAiTitle = true;
      repairedTitle = true;
    }
    const button = document.createElement('button'); button.className = `history-item${chat.id === currentChatId ? ' active' : ''}`;
    button.textContent = chat.title || 'New conversation'; button.title = button.textContent;
    button.disabled = busy;
    button.addEventListener('click', () => openChat(chat.id)); historyList.append(button);
  }
  if (repairedTitle) saveChats();
}
const SAFE_REPLY_TAGS = new Set(['a', 'b', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'li', 'ol', 'p', 'pre', 's', 'small', 'span', 'strong', 'u', 'ul', 'big']);
const DROP_REPLY_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'img', 'video', 'audio']);
const MATHML_NS = 'http://www.w3.org/1998/Math/MathML';
const LATEX_SYMBOLS = {
  alpha: ['α', 'mi'], beta: ['β', 'mi'], gamma: ['γ', 'mi'], delta: ['δ', 'mi'], epsilon: ['ε', 'mi'], theta: ['θ', 'mi'], lambda: ['λ', 'mi'], mu: ['μ', 'mi'], pi: ['π', 'mi'], rho: ['ρ', 'mi'], sigma: ['σ', 'mi'], phi: ['φ', 'mi'], omega: ['ω', 'mi'],
  Gamma: ['Γ', 'mi'], Delta: ['Δ', 'mi'], Theta: ['Θ', 'mi'], Lambda: ['Λ', 'mi'], Pi: ['Π', 'mi'], Sigma: ['Σ', 'mi'], Phi: ['Φ', 'mi'], Omega: ['Ω', 'mi'], zeta: ['ζ', 'mi'],
  sum: ['∑', 'mo'], prod: ['∏', 'mo'], int: ['∫', 'mo'], oint: ['∮', 'mo'], infty: ['∞', 'mo'], cdot: ['·', 'mo'], times: ['×', 'mo'], div: ['÷', 'mo'], pm: ['±', 'mo'], mp: ['∓', 'mo'],
  le: ['≤', 'mo'], leq: ['≤', 'mo'], ge: ['≥', 'mo'], geq: ['≥', 'mo'], neq: ['≠', 'mo'], approx: ['≈', 'mo'], equiv: ['≡', 'mo'], to: ['→', 'mo'], rightarrow: ['→', 'mo'], leftarrow: ['←', 'mo'], in: ['∈', 'mo'], notin: ['∉', 'mo'], times: ['×', 'mo'], partial: ['∂', 'mo'], nabla: ['∇', 'mo'],
  lbrace: ['{', 'mo'], rbrace: ['}', 'mo'], langle: ['⟨', 'mo'], rangle: ['⟩', 'mo'], quad: ['\u00a0\u00a0', 'mtext'],qquad: ['\u00a0\u00a0\u00a0\u00a0', 'mtext']
};

function mathNode(name, text = '') {
  const node = document.createElementNS(MATHML_NS, name);
  if (text) node.textContent = text;
  return node;
}

function renderLatexMath(parent, source, display = false) {
  const wrapper = document.createElement(display ? 'div' : 'span');
  wrapper.className = display ? 'math-display' : 'math-inline';
  const math = mathNode('math');
  math.setAttribute('display', display ? 'block' : 'inline');
  const tokens = source.match(/\\[a-zA-Z]+|\\.|[{}_^]|\d+(?:\.\d+)?|[A-Za-z]+|\s+|[^\s]/g) || [];
  let index = 0;

  function group() {
    while (/^\s+$/.test(tokens[index] || '')) index++;
    if (tokens[index] !== '{') return atom();
    index++;
    const row = parseRow(true);
    if (tokens[index] === '}') index++;
    return row;
  }

  function atom() {
    const token = tokens[index++];
    if (!token) return mathNode('mrow');
    if (token === '{') { index--; return group(); }
    if (/^\\(?:frac|dfrac|tfrac)$/.test(token)) {
      const fraction = mathNode('mfrac'); fraction.append(group(), group()); return fraction;
    }
    if (token === '\\sqrt') {
      const root = mathNode('msqrt'); root.append(group()); return root;
    }
    if (/^\\(?:left|right|displaystyle|textstyle)$/.test(token)) return atom();
    if (/^\\(?:mathrm|mathbf|mathit|mathbb|operatorname|text)$/.test(token)) {
      const value = group();
      const variant = { '\\mathrm': 'normal', '\\mathbf': 'bold', '\\mathit': 'italic', '\\mathbb': 'double-struck' }[token];
      if (variant) value.setAttribute('mathvariant', variant);
      return value;
    }
    if (token.startsWith('\\')) {
      const command = token.slice(1);
      if (command === ',') return mathNode('mspace', ' ');
      if (command === ';' || command === 'quad' || command === 'qquad') return mathNode('mspace', ' ');
      if (command === '!' || command === ' ') return mathNode('mspace');
      if (command === '{' || command === '}' || command === '(' || command === ')' || command === '[' || command === ']') return mathNode('mo', command);
      const [symbol, kind] = LATEX_SYMBOLS[command] || [command, /^[A-Za-z]+$/.test(command) ? 'mi' : 'mo'];
      return mathNode(kind, symbol);
    }
    if (/^\s+$/.test(token)) return mathNode('mspace', ' ');
    if (/^\d/.test(token)) return mathNode('mn', token);
    if (/^[A-Za-z]+$/.test(token)) return mathNode('mi', token);
    return mathNode('mo', token);
  }

  function parseRow(stopAtBrace = false) {
    const row = mathNode('mrow');
    while (index < tokens.length) {
      if (tokens[index] === '}' && stopAtBrace) break;
      if (tokens[index] === '}' && !stopAtBrace) { index++; continue; }
      let base = atom();
      let subscript = null, superscript = null;
      while (tokens[index] === '_' || tokens[index] === '^') {
        const marker = tokens[index++];
        const value = group();
        if (marker === '_') subscript = value; else superscript = value;
      }
      if (subscript && superscript) {
        const combined = mathNode('msubsup'); combined.append(base, subscript, superscript); base = combined;
      } else if (subscript) {
        const combined = mathNode('msub'); combined.append(base, subscript); base = combined;
      } else if (superscript) {
        const combined = mathNode('msup'); combined.append(base, superscript); base = combined;
      }
      row.append(base);
    }
    return row;
  }

  math.append(parseRow());
  wrapper.append(math);
  parent.append(wrapper);
}

function appendInlineFormatting(parent, text) {
  const pattern = /(\\\([\s\S]+?\\\)|\$(?!\$)[^$\n]+\$(?!\$)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_|`[^`\n]+`)/g;
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    parent.append(document.createTextNode(text.slice(cursor, match.index)));
    const token = match[0];
    if (token.startsWith('\\(') || token.startsWith('$')) {
      renderLatexMath(parent, token.startsWith('\\(') ? token.slice(2, -2) : token.slice(1, -1));
      cursor = match.index + token.length;
      continue;
    }
    let tag = 'span', value = token;
    if (token.startsWith('**') || token.startsWith('__')) { tag = 'strong'; value = token.slice(2, -2); }
    else if (token.startsWith('~~')) { tag = 'del'; value = token.slice(2, -2); }
    else if (token.startsWith('`')) { tag = 'code'; value = token.slice(1, -1); }
    else { tag = 'em'; value = token.slice(1, -1); }
    const element = document.createElement(tag); element.textContent = value; parent.append(element);
    cursor = match.index + token.length;
  }
  parent.append(document.createTextNode(text.slice(cursor)));
}

function appendFormattedText(parent, text) {
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const heading = line.match(/^\s{0,3}(#{1,6})\s+(.+)$/);
    if (heading) {
      const element = document.createElement(`h${heading[1].length}`);
      appendInlineFormatting(element, heading[2]); parent.append(element);
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      parent.append(document.createElement('hr'));
    } else if (/^\s*>\s?/.test(line)) {
      const quote = document.createElement('blockquote');
      appendInlineFormatting(quote, line.replace(/^\s*>\s?/, '')); parent.append(quote);
    } else if (/^\s*[([{]?\s*\\(?:frac|sum|prod|int|oint|sqrt|zeta|alpha|beta|gamma|delta|theta|lambda|pi|sigma|phi|omega|infty)\b/.test(line) && !/[.!?]\s/.test(line)) {
      const expression = line.trim().replace(/^[([{]\s*/, '').replace(/\s*[)\]}]$/, '');
      renderLatexMath(parent, expression);
    } else {
      appendInlineFormatting(parent, line);
      if (index < lines.length - 1) parent.append(document.createElement('br'));
    }
  });
}

const CODE_TOKEN_PATTERN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|if|else|for|while|class|new|async|await|import|from|export|default|try|catch|throw|true|false|null|undefined|def|print|public|static|void|int|string|boolean|None|True|False|fn|mut|impl|struct|use|mod|package|func|go|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE)\b|\b\d+(?:\.\d+)?\b|\b[A-Za-z_$][\w$]*(?=\s*\()|[{}[\]();,.])/g;
const CODE_TOKEN_CLASSES = new Map([
  ['comment', 'tok-comment'], ['string', 'tok-string'], ['keyword', 'tok-keyword'],
  ['number', 'tok-number'], ['function', 'tok-function'], ['punctuation', 'tok-punctuation']
]);

function classifyCodeToken(token) {
  if (/^(\/\/|\/\*|#)/.test(token)) return 'comment';
  if (/^["'`]/.test(token)) return 'string';
  if (/^(?:\d)/.test(token)) return 'number';
  if (/^[{}[\]();,.]$/.test(token)) return 'punctuation';
  if (/^(?:const|let|var|function|return|if|else|for|while|class|new|async|await|import|from|export|default|try|catch|throw|true|false|null|undefined|def|print|public|static|void|int|string|boolean|None|True|False|fn|mut|impl|struct|use|mod|package|func|go|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|CREATE|TABLE)$/.test(token)) return 'keyword';
  if (/^[A-Za-z_$][\w$]*$/.test(token)) return 'function';
  return null;
}

function appendHighlightedCode(codeElement, source) {
  let cursor = 0;
  for (const match of source.matchAll(CODE_TOKEN_PATTERN)) {
    codeElement.append(document.createTextNode(source.slice(cursor, match.index)));
    const token = match[0];
    const kind = classifyCodeToken(token);
    if (kind) {
      const span = document.createElement('span'); span.className = CODE_TOKEN_CLASSES.get(kind); span.textContent = token; codeElement.append(span);
    } else codeElement.append(document.createTextNode(token));
    cursor = match.index + token.length;
  }
  codeElement.append(document.createTextNode(source.slice(cursor)));
}

function appendCodeBlock(parent, source, language = '') {
  const wrapper = document.createElement('div'); wrapper.className = 'rich-code-block';
  const toolbar = document.createElement('div'); toolbar.className = 'code-toolbar';
  const label = document.createElement('span'); label.className = 'code-language'; label.textContent = language || 'Code'; toolbar.append(label);
  const copyButton = document.createElement('button'); copyButton.type = 'button'; copyButton.className = 'copy-code'; copyButton.textContent = 'Copy'; copyButton.setAttribute('aria-label', 'Copy code');
  copyButton.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(source); copyButton.textContent = 'Copied!'; }
    catch { copyButton.textContent = 'Copy unavailable'; }
    window.setTimeout(() => { copyButton.textContent = 'Copy'; }, 1500);
  });
  toolbar.append(copyButton);
  const pre = document.createElement('pre'); const code = document.createElement('code');
  if (language) code.className = `language-${language.replace(/[^\w+-]/g, '')}`;
  appendHighlightedCode(code, source); pre.append(code); wrapper.append(toolbar, pre); parent.append(wrapper);
}

function appendSafeReplyNode(parent, node, fencedCode, mathExpressions) {
  if (node.nodeType === Node.TEXT_NODE) { appendFormattedText(parent, node.nodeValue || ''); return; }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const tag = node.tagName.toLowerCase();
  if (tag === 'veditalk-code-block') {
    const index = Number(node.getAttribute('data-code-index'));
    const block = fencedCode[index];
    if (block) appendCodeBlock(parent, block.code, block.language);
    return;
  }
  if (tag === 'veditalk-math-block') {
    const expression = mathExpressions[Number(node.getAttribute('data-math-index'))];
    if (expression) renderLatexMath(parent, expression, true);
    return;
  }
  if (tag === 'pre') {
    const codeNode = node.querySelector('code');
    const languageClass = codeNode?.className.match(/(?:^|\s)language-([\w+-]+)/);
    appendCodeBlock(parent, node.textContent || '', languageClass?.[1] || '');
    return;
  }
  if (DROP_REPLY_TAGS.has(tag)) return;
  if (!SAFE_REPLY_TAGS.has(tag)) {
    for (const child of node.childNodes) appendSafeReplyNode(parent, child, fencedCode, mathExpressions);
    return;
  }
  const element = document.createElement(tag === 'big' ? 'span' : tag);
  if (tag === 'big' || (tag === 'span' && node.classList.contains('large'))) element.className = 'text-large';
  if (tag === 'a') {
    const href = node.getAttribute('href') || '';
    if (/^(https?:|mailto:)/i.test(href)) { element.href = href; element.target = '_blank'; element.rel = 'noopener noreferrer'; }
  }
  if (tag === 'code') element.textContent = node.textContent || '';
  else for (const child of node.childNodes) appendSafeReplyNode(element, child, fencedCode, mathExpressions);
  parent.append(element);
}

function renderAssistantReply(container, text) {
  const fragment = document.createDocumentFragment();
  const fencedCode = [];
  const mathExpressions = [];
  const normalizedText = String(text)
    .replace(/&#(?:x([\da-f]{1,6})|(\d{1,7}));/gi, (match, hex, decimal) => {
      const codePoint = parseInt(hex || decimal, hex ? 16 : 10);
      return codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    })
    .replace(/\\([*_])/g, '$1')
    .replace(/\*\s+\*([A-Za-z][^*\n]*:\*)/g, '*$1');
  let prepared = normalizedText.replace(/```([^\r\n`]*)\r?\n([\s\S]*?)(?:```|$)/g, (_match, language, code) => {
    const index = fencedCode.push({ language: language.trim().split(/\s+/)[0] || '', code }) - 1;
    return `<veditalk-code-block data-code-index="${index}"></veditalk-code-block>`;
  });
  prepared = prepared.replace(/\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g, (_match, bracketMath, dollarMath) => {
    const index = mathExpressions.push(bracketMath || dollarMath) - 1;
    return `<veditalk-math-block data-math-index="${index}"></veditalk-math-block>`;
  });
  const parsed = new DOMParser().parseFromString(prepared, 'text/html');
  for (const node of parsed.body.childNodes) appendSafeReplyNode(fragment, node, fencedCode, mathExpressions);
  container.append(fragment);
}

function addMessage(role, text, { error = false, typing = false, messageIndex = null, timestamp = null } = {}) {
  const row = document.createElement('div'); row.className = `message ${role}${error ? ' error' : ''}`;
  if (messageIndex !== null) row.dataset.messageIndex = String(messageIndex);
  if (role === 'assistant') { const avatar = document.createElement('div'); avatar.className = 'assistant-avatar'; if (typing) { avatar.classList.add('assistant-avatar-thinking', 'thinking-spin'); startThinkingMotion(avatar); } avatar.textContent = 'v'; row.append(avatar); }
  const content = document.createElement('div'); content.className = typing ? 'message-content typing' : `message-content${role === 'assistant' && !error ? ' rich-content' : ''}`;
  if (typing) content.setAttribute('aria-label', 'Veditalk is thinking');
  else if (role === 'assistant' && !error) {
    renderAssistantReply(content, text);
    const replyActions = document.createElement('div'); replyActions.className = 'reply-actions';
    const copyReply = document.createElement('button'); copyReply.type = 'button'; copyReply.className = 'copy-reply message-icon-button'; copyReply.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>'; copyReply.setAttribute('aria-label', 'Copy reply'); copyReply.title = 'Copy reply';
    copyReply.addEventListener('click', async () => {
      try {
        const copyContent = content.cloneNode(true);
        copyContent.querySelectorAll('.copy-reply, .code-toolbar').forEach(element => element.remove());
        await navigator.clipboard.writeText(copyContent.innerText || copyContent.textContent || text);
        copyReply.classList.add('copied'); copyReply.title = 'Copied';
      }
      catch { copyReply.title = 'Copy unavailable'; }
      window.setTimeout(() => { copyReply.classList.remove('copied'); copyReply.title = 'Copy reply'; }, 1500);
    });
    replyActions.append(copyReply); appendMessageTime(replyActions, timestamp); content.append(replyActions);
  }
  else content.textContent = text;
  if (role === 'user' && messageIndex !== null) {
    const actions = document.createElement('div'); actions.className = 'user-message-actions';
    const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'message-icon-button'; copy.setAttribute('aria-label', 'Copy message'); copy.title = 'Copy message'; copy.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(text); copy.classList.add('copied'); copy.title = 'Copied'; } catch { copy.title = 'Copy unavailable'; } window.setTimeout(() => { copy.classList.remove('copied'); copy.title = 'Copy message'; }, 1500); }); actions.append(copy);
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'edit-message message-icon-button'; edit.setAttribute('aria-label', 'Edit message'); edit.title = 'Edit message'; edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z"/></svg>';
    edit.addEventListener('click', () => beginMessageEdit(messageIndex)); actions.append(edit); row.append(content, actions);
    appendMessageTime(actions, timestamp);
  } else row.append(content);
  messagesEl.append(row); scrollToBottom(); return row;
}
function appendMessageTime(parent, timestamp) {
  if (!timestamp) return;
  const time = document.createElement('time'); time.className = 'message-time'; time.dateTime = new Date(timestamp).toISOString();
  time.textContent = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));
  time.title = `Sent ${new Date(timestamp).toLocaleString()}`; parent.append(time);
}
function beginMessageEdit(messageIndex) {
  if (busy) return;
  const chat = currentChat(); const message = chat?.messages[messageIndex];
  if (!message || message.role !== 'user') return;
  const row = messagesEl.querySelector(`.message[data-message-index="${messageIndex}"]`);
  const content = row?.querySelector('.message-content'); if (!content) return;
  content.replaceChildren();
  const form = document.createElement('form'); form.className = 'edit-message-form';
  const textarea = document.createElement('textarea'); textarea.value = message.content; textarea.rows = Math.min(8, Math.max(2, message.content.split('\n').length)); textarea.setAttribute('aria-label', 'Edit your message');
  const note = document.createElement('span'); note.className = 'edit-reset-note'; note.textContent = 'Your chat will reset from here';
  const actions = document.createElement('div'); actions.className = 'edit-form-actions';
  const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'edit-cancel'; cancel.textContent = 'Cancel'; cancel.addEventListener('click', () => renderMessages(chat));
  const save = document.createElement('button'); save.type = 'submit'; save.className = 'edit-save'; save.textContent = 'Save & resend';
  const originalText = message.content.trim();
  const updateSaveAvailability = () => { save.disabled = !textarea.value.trim() || textarea.value.trim() === originalText; };
  textarea.addEventListener('input', updateSaveAvailability); updateSaveAvailability();
  actions.append(note, cancel, save); form.append(textarea, actions);
  form.addEventListener('submit', event => {
    event.preventDefault(); const edited = textarea.value.trim();
    if (!edited || edited === originalText) { updateSaveAvailability(); textarea.focus(); return; }
    chat.messages = chat.messages.slice(0, messageIndex);
    chat.title = 'New conversation'; chat.titleGenerated = false; chat.titleGenerating = false; chat.titleRequestId = (chat.titleRequestId || 0) + 1;
    saveChats(); renderMessages(chat); sendMessage(edited);
  });
  content.append(form); textarea.focus(); textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}
function startThinkingMotion(avatar) {
  const motions = ['thinking-spin', 'thinking-pulse', 'thinking-tilt', 'thinking-glow'];
  thinkingMotionIndex = 0;
  clearInterval(thinkingMotionTimer);
  thinkingMotionTimer = window.setInterval(() => {
    avatar.classList.remove(...motions);
    thinkingMotionIndex = (thinkingMotionIndex + 1) % motions.length;
    const nextMotion = motions[thinkingMotionIndex];
    avatar.classList.add('thinking-rest');
    window.setTimeout(() => {
      if (!avatar.isConnected) return;
      avatar.classList.remove('thinking-rest');
      avatar.classList.add(nextMotion);
    }, 320);
  }, 5000);
}
function scrollToBottom() { const area = document.querySelector('#conversation'); area.scrollTop = area.scrollHeight; }
function renderMessages(chat) {
  messagesEl.replaceChildren(); welcomeEl.hidden = Boolean(chat?.messages?.length);
  if (chat) chat.messages.forEach((message, index) => addMessage(message.role, message.content, { messageIndex: index, timestamp: message.createdAt }));
  scrollToBottom(); renderHistory();
}
function newChat() { if (busy) return; currentChatId = null; input.value = ''; input.style.height = 'auto'; renderMessages(null); dismissMobileSidebar(); input.focus(); }
function openChat(id) { if (busy) return; currentChatId = id; renderMessages(currentChat()); dismissMobileSidebar(); }
function closeSidebar() {
  document.querySelector('#scrim').classList.remove('show');
  if (window.matchMedia('(max-width: 700px)').matches) sidebar.classList.remove('open');
  else document.querySelector('.app-shell').classList.add('sidebar-collapsed');
}
function dismissMobileSidebar() { if (window.matchMedia('(max-width: 700px)').matches) closeSidebar(); }
function openSidebar() {
  if (window.matchMedia('(max-width: 700px)').matches) { sidebar.classList.add('open'); document.querySelector('#scrim').classList.add('show'); }
  else document.querySelector('.app-shell').classList.remove('sidebar-collapsed');
}
function setTheme(theme, persist = true) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]').content = dark ? '#17151f' : '#fcfbff';
  if (persist) localStorage.setItem(THEME_KEY, theme);
  document.querySelector('#appearanceSetting').value = theme;
  for (const button of document.querySelectorAll('.theme-toggle')) {
    const label = dark ? 'Switch to light mode' : 'Switch to dark mode';
    button.setAttribute('aria-label', label); button.title = label;
  }
}
function setBusy(value) {
  busy = value; document.body.classList.toggle('busy', value); input.disabled = value; sendButton.disabled = value ? false : !input.value.trim();
  sendButton.classList.toggle('is-stop', value); sendButton.setAttribute('aria-label', value ? 'Stop generating' : 'Send message');
  for (const button of document.querySelectorAll('#newChat, #newChatTop, #clearHistory, .history-item')) button.disabled = value;
  statusEl.textContent = value ? 'Veditalk is thinking…' : 'Ready when you are';
}
function showError(text) { addMessage('assistant', text, { error: true }); }
function isGenericChatTitle(title) {
  return /^(new\s+(conversation|convo)|conversation|chat|untitled)$/i.test(String(title || '').trim());
}
function fallbackChatTitle(chat) {
  const firstUserMessage = chat.messages.find(message => message.role === 'user')?.content || '';
  const normalized = firstUserMessage.replace(/\s+/g, ' ').trim();
  if (!normalized) return 'New conversation';
  if (/^(hi|hey|hello|hiya|yo|sup|good morning|good afternoon|good evening)[!.?\s]*$/i.test(normalized)) return 'Friendly Hello';
  const words = normalized.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [];
  const title = words.slice(0, 6).join(' ');
  return title ? title.charAt(0).toLocaleUpperCase() + title.slice(1) : 'New conversation';
}
async function generateChatTitle(chat) {
  if (chat.titleGenerating || chat.titleGenerated) return;
  const requestId = (chat.titleRequestId || 0) + 1;
  chat.titleRequestId = requestId;
  chat.titleGenerating = true;
  chat.titleError = '';
  const getTranscript = () => chat.messages.slice(0, 6).map(message => `${message.role === 'assistant' ? 'Veditalk' : 'User'}: ${message.content.slice(0, 500)}`).join('\n');
  const transcript = getTranscript();
  renderHistory();
  let lastError = 'Could not create a chat title.';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (attempt) await new Promise(resolve => window.setTimeout(resolve, 900));
      const response = await fetch(CHAT_API_URL, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'chat',
          model: 'glm',
          systemInstruction: 'Create a specific, natural title for the conversation. Return only a title of 2 to 6 words, with no quotes or explanation. Use the conversation topic, not a copy of the first message. For a greeting, use a warm title such as Friendly Hello. Never return New conversation, New convo, Chat, Conversation, or Untitled.',
          messages: [{ role: 'user', content: `Create a title for this conversation:\n\n${transcript}` }]
        })
      });
      const data = await response.json().catch(() => ({}));
      const title = String(data.title || data.response || '').replace(/[\r\n"']/g, ' ').trim().replace(/\s+/g, ' ').slice(0, 56);
      if (!response.ok || !title || isGenericChatTitle(title)) throw new Error(data.error || 'The AI returned a generic title. Please try again.');
      if (!chats.some(item => item.id === chat.id) || chat.titleRequestId !== requestId) return;
      if (getTranscript() !== transcript) {
        chat.titleGenerating = false; renderHistory();
        window.setTimeout(() => { if (chats.some(item => item.id === chat.id) && !chat.titleGenerating && !chat.titleGenerated) void generateChatTitle(chat); }, 900);
        return;
      }
      chat.title = title; chat.titleGenerated = true; chat.titleAttempted = true; chat.titleSource = 'ai'; chat.titleGenerating = false; chat.titleError = '';
      saveChats(); renderHistory(); return;
    } catch (error) {
      lastError = error.message || lastError;
    }
  }
  if (chat.titleRequestId === requestId && chats.some(item => item.id === chat.id)) {
    chat.title = fallbackChatTitle(chat);
    chat.titleGenerated = true;
    chat.titleAttempted = true;
    chat.titleGenerating = false;
    chat.titleError = lastError;
    saveChats(); renderHistory();
  }
}
async function generateLegacyChatTitles() {
  const chatsToName = [];
  for (const chat of chats) {
    const firstUserMessage = chat.messages.find(message => message.role === 'user')?.content || '';
    if (firstUserMessage && (chat.titleNeedsAiTitle || isGenericChatTitle(chat.title))) {
      if (isGenericChatTitle(chat.title)) chat.title = fallbackChatTitle(chat);
      chat.titleGenerated = false;
      chat.titleNeedsAiTitle = true;
      chatsToName.push(chat);
    } else if (firstUserMessage && chat.titleSource !== 'ai' && !chat.titleAttempted && (chat.title === fallbackChatTitle(chat) || (!chat.titleGenerated && chat.title === firstUserMessage.slice(0, 42)))) {
      chat.titleGenerated = false;
      chat.titleNeedsAiTitle = true;
      chatsToName.push(chat);
    }
  }
  saveChats(); renderHistory();
  for (const chat of chatsToName) {
    await generateChatTitle(chat);
    chat.titleNeedsAiTitle = false;
  }
  saveChats(); renderHistory();
}
function getChatPreferences() {
  const styles = {
    professional: 'Use a professional, polished, helpful tone. Be clear, organized, and natural.',
    plain: 'Use plain, direct language. Prefer short sentences and explain jargon simply.',
    genz: 'Use a friendly, youthful, casual Gen-Z tone. Keep slang light and natural; do not force trends or sacrifice clarity.'
  };
  const style = preferences.style === 'custom' ? preferences.customStyle.trim() : styles[preferences.style];
  const emoji = {
    less: 'Use no emojis unless one is genuinely useful.',
    medium: 'Use emojis occasionally when they fit the conversation.',
    more: 'Use emojis often to add warmth and expression, while keeping answers readable.'
  }[preferences.emojis];
  const math = 'For mathematical expressions, use \\( ... \\) inline or \\[ ... \\] on separate lines. Keep equations out of code blocks.';
  return [style, emoji, math].filter(Boolean).join('\n');
}

async function sendMessage(text) {
  const prompt = text.trim(); if (!prompt || busy) return;
  let chat = currentChat();
  if (!chat) { chat = { id: makeId(), title: 'New conversation', messages: [], updatedAt: Date.now() }; chats.push(chat); currentChatId = chat.id; }
  const userTimestamp = Date.now(); chat.messages.push({ role: 'user', content: prompt, createdAt: userTimestamp }); chat.updatedAt = userTimestamp;
  if (!chat.titleGenerated && isGenericChatTitle(chat.title)) chat.title = fallbackChatTitle(chat);
  welcomeEl.hidden = true; addMessage('user', prompt, { messageIndex: chat.messages.length - 1, timestamp: userTimestamp }); input.value = ''; input.style.height = 'auto'; sendButton.disabled = true; saveChats(); renderHistory();
  const typingRow = addMessage('assistant', '', { typing: true }); setBusy(true);
  try {
    activeRequest = new AbortController();
    const response = await fetch(CHAT_API_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'chat', model: 'glm', messages: chat.messages, systemInstruction: getChatPreferences() }), signal: activeRequest.signal });
    const data = await response.json().catch(() => ({}));
    typingRow.remove();
    if (!response.ok) throw new Error(data.error || `The server returned ${response.status}.`);
    const answer = typeof data.response === 'string' ? data.response : typeof data.reply === 'string' ? data.reply : data.choices?.[0]?.message?.content;
    if (!answer) throw new Error('The AI returned an empty reply. Please try again.');
    const assistantTimestamp = Date.now(); chat.messages.push({ role: 'assistant', content: answer, createdAt: assistantTimestamp }); chat.updatedAt = assistantTimestamp; saveChats(); addMessage('assistant', answer, { messageIndex: chat.messages.length - 1, timestamp: assistantTimestamp }); renderHistory();
    if (!chat.titleGenerated) void generateChatTitle(chat);
  } catch (error) {
    typingRow.remove();
    if (error.name === 'AbortError') { showError('Response stopped.'); return; }
    const message = error instanceof TypeError ? 'I couldn’t reach Veditalk. Check your internet connection and make sure the Cloudflare Worker is set up.' : error.message;
    showError(message);
  } finally { activeRequest = null; clearInterval(thinkingMotionTimer); thinkingMotionTimer = null; setBusy(false); input.focus(); }
}

form.addEventListener('submit', event => { event.preventDefault(); if (busy) activeRequest?.abort(); else sendMessage(input.value); });
input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 180)}px`; sendButton.disabled = busy || !input.value.trim(); });
input.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); form.requestSubmit(); } });
document.querySelector('#newChat').addEventListener('click', newChat);
document.querySelector('#newChatTop').addEventListener('click', newChat);
for (const button of document.querySelectorAll('.theme-toggle')) button.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  setTheme(next);
});
const settingsDialog = document.querySelector('#settingsDialog');
const chatStyleSetting = document.querySelector('#chatStyleSetting');
const customStyleField = document.querySelector('#customStyleField');
const customStyleInput = document.querySelector('#customStyleInput');
const emojiSetting = document.querySelector('#emojiSetting');
chatStyleSetting.value = preferences.style;
customStyleInput.value = preferences.customStyle;
emojiSetting.value = preferences.emojis;
customStyleField.hidden = preferences.style !== 'custom';
document.querySelector('#openSettings').addEventListener('click', () => settingsDialog.showModal());
document.querySelector('#closeSettings').addEventListener('click', () => settingsDialog.close());
settingsDialog.addEventListener('click', event => { if (event.target === settingsDialog) settingsDialog.close(); });
document.querySelector('#appearanceSetting').addEventListener('change', event => setTheme(event.target.value));
chatStyleSetting.addEventListener('change', () => { preferences.style = chatStyleSetting.value; customStyleField.hidden = preferences.style !== 'custom'; savePreferences(); });
customStyleInput.addEventListener('input', () => { preferences.customStyle = customStyleInput.value; savePreferences(); });
emojiSetting.addEventListener('change', () => { preferences.emojis = emojiSetting.value; savePreferences(); });
document.querySelectorAll('.suggestion').forEach(button => button.addEventListener('click', () => { input.value = button.dataset.prompt; input.dispatchEvent(new Event('input')); sendMessage(input.value); }));
document.querySelector('#clearHistory').addEventListener('click', () => { if (busy || !chats.length) return; chats = []; currentChatId = null; saveChats(); renderMessages(null); });
document.querySelector('#openSidebar').addEventListener('click', openSidebar);
document.querySelector('#closeSidebar').addEventListener('click', closeSidebar);
document.querySelector('#openInfo').addEventListener('click', () => document.querySelector('#infoDialog').showModal());
document.querySelector('#closeInfo').addEventListener('click', () => document.querySelector('#infoDialog').close());
document.querySelector('#infoDialog').addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); });
document.querySelector('#scrim').addEventListener('click', closeSidebar);
document.addEventListener('keydown', event => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); newChat(); } });
setTheme(localStorage.getItem(THEME_KEY) || 'light', false);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (localStorage.getItem(THEME_KEY) === 'system') setTheme('system', false); });
if (chats.length) { currentChatId = [...chats].sort((a, b) => b.updatedAt - a.updatedAt)[0].id; renderMessages(currentChat()); } else renderHistory();
void generateLegacyChatTitles();

// A tiny optional buddy that wanders around the screen and celebrates the V logos.
const buddy = document.querySelector('#buddy');
const buddyLayer = document.querySelector('#buddyLayer');
const buddyTrail = document.querySelector('#buddyTrail');
const buddyHearts = document.querySelector('#buddyHearts');
const buddyToggle = document.querySelector('#buddyToggle');
const buddySize = 42;
let buddyActive = false;
let buddyFrame = 0;
let buddyTarget = null;
let buddyLastTime = 0;
let buddyBlinkTimer;
let buddyHeartCooldown = 0;
let buddyX = 0;
let buddyY = 0;
let buddyTrailMarks = [];
let buddyLastTrail = 0;
let buddyKeys = new Set();
let buddyOldInert = null;
let joystickVector = { x: 0, y: 0 };
let joystickPointer = null;
const joystick = document.querySelector('#buddyJoystick');
const joystickKnob = document.querySelector('#joystickKnob');

function buddyBounds() {
  return { width: Math.max(0, window.innerWidth - buddySize), height: Math.max(0, window.innerHeight - buddySize) };
}
function placeBuddy(x, y) { buddy.style.transform = `translate3d(${x}px, ${y}px, 0)`; }
function chooseBuddyTarget() {
  const bounds = buddyBounds();
  buddyTarget = { x: 12 + Math.random() * Math.max(0, bounds.width - 24), y: 12 + Math.random() * Math.max(0, bounds.height - 24) };
  buddy.classList.add('buddy-walking');
}
function addBuddyTrail(time) {
  if (time - buddyLastTrail < 72) return;
  buddyLastTrail = time;
  const mark = document.createElement('span'); mark.className = 'buddy-trail-mark';
  mark.style.transform = `translate3d(${buddyX + buddySize / 2 - 3}px, ${buddyY + buddySize / 2 - 3}px, 0)`;
  buddyTrail.append(mark); buddyTrailMarks.push(mark);
  while (buddyTrailMarks.length > 13) buddyTrailMarks.shift().remove();
}
function celebrateBuddyLogo() {
  const now = performance.now();
  if (now < buddyHeartCooldown) return;
  buddyHeartCooldown = now + 900;
  const rect = buddy.getBoundingClientRect();
  for (let i = 0; i < 7; i++) {
    const heart = document.createElement('span'); heart.className = 'buddy-heart'; heart.textContent = Math.random() > .28 ? '♥' : '♡';
    heart.style.left = `${rect.left + rect.width / 2 + (Math.random() * 30 - 15)}px`;
    heart.style.top = `${rect.top - 3}px`;
    heart.style.setProperty('--heart-x', `${Math.random() * 84 - 42}px`);
    heart.style.setProperty('--heart-rotate', `${Math.random() * 44 - 22}deg`);
    heart.style.setProperty('--heart-delay', `${i * 55 + Math.random() * 100}ms`);
    heart.style.fontSize = `${13 + Math.random() * 11}px`;
    buddyHearts.append(heart);
    window.setTimeout(() => heart.remove(), 1550);
  }
}
function checkBuddyLogo() {
  const buddyRect = buddy.getBoundingClientRect();
  const centerX = buddyRect.left + buddyRect.width / 2;
  const centerY = buddyRect.top + buddyRect.height / 2;
  const logos = document.querySelectorAll('.brand-mark, .welcome-mark');
  for (const logo of logos) {
    if (logo.closest('[hidden]')) continue;
    const rect = logo.getBoundingClientRect();
    if (centerX >= rect.left - 15 && centerX <= rect.right + 15 && centerY >= rect.top - 15 && centerY <= rect.bottom + 15) {
      celebrateBuddyLogo(); return;
    }
  }
}
function moveBuddy(time) {
  if (!buddyActive) return;
  buddyFrame = requestAnimationFrame(moveBuddy);
  const elapsed = Math.min((time - (buddyLastTime || time)) / 1000, .05); buddyLastTime = time;
  const keySpeed = 245 * elapsed;
  const moveX = Number(buddyKeys.has('d')) - Number(buddyKeys.has('a')) + joystickVector.x;
  const moveY = Number(buddyKeys.has('s')) - Number(buddyKeys.has('w')) + joystickVector.y;
  const moveLength = Math.hypot(moveX, moveY);
  if (moveLength > .03) {
    buddyX += moveX / Math.max(1, moveLength) * keySpeed;
    buddyY += moveY / Math.max(1, moveLength) * keySpeed;
    const bounds = buddyBounds(); buddyX = Math.max(0, Math.min(bounds.width, buddyX)); buddyY = Math.max(0, Math.min(bounds.height, buddyY));
    buddyTarget = null; placeBuddy(buddyX, buddyY); addBuddyTrail(time); checkBuddyLogo(); return;
  }
}
function startBuddy() {
  buddyActive = true; buddyLayer.classList.add('active'); buddyLayer.setAttribute('aria-hidden', 'false'); buddyToggle.classList.add('active');
  buddyOldInert = document.querySelector('.app-shell').inert; document.querySelector('.app-shell').inert = true;
  buddyToggle.setAttribute('aria-label', 'Hide the Veditalk buddy'); buddyToggle.title = 'Hide the little buddy';
  const bounds = buddyBounds(); buddyX = Math.random() * bounds.width; buddyY = Math.random() * bounds.height;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { buddyX = window.innerWidth / 2 - buddySize / 2; buddyY = window.innerHeight / 2 - buddySize / 2; }
  placeBuddy(buddyX, buddyY); buddyTarget = null; buddyLastTime = 0; buddyHeartCooldown = 0;
  buddy.focus({ preventScroll: true });
  joystick.classList.add('visible');
  buddyFrame = requestAnimationFrame(moveBuddy);
  buddyBlinkTimer = window.setInterval(() => { buddy.classList.add('buddy-blink'); window.setTimeout(() => buddy.classList.remove('buddy-blink'), 180); }, 2400 + Math.random() * 1700);
}
function stopBuddy() {
  buddyActive = false; cancelAnimationFrame(buddyFrame); clearInterval(buddyBlinkTimer);
  document.querySelector('.app-shell').inert = buddyOldInert ?? false; buddyOldInert = null; buddyKeys.clear();
  joystick.classList.remove('visible'); joystickVector = { x: 0, y: 0 }; joystickPointer = null; joystickKnob.style.transform = 'translate(0, 0)';
  buddyTarget = null; buddyLayer.classList.remove('active'); buddyLayer.setAttribute('aria-hidden', 'true'); buddyToggle.classList.remove('active');
  buddyToggle.setAttribute('aria-label', 'Summon the Veditalk buddy'); buddyToggle.title = 'Summon a little buddy';
  buddyTrailMarks.forEach(mark => mark.remove()); buddyTrailMarks = []; buddyHearts.replaceChildren();
}
buddyToggle.addEventListener('click', () => buddyActive ? stopBuddy() : startBuddy());
function updateJoystick(event) {
  const rect = joystick.getBoundingClientRect();
  const radius = rect.width / 2;
  let dx = event.clientX - (rect.left + radius), dy = event.clientY - (rect.top + radius);
  const distance = Math.hypot(dx, dy), max = radius - 25;
  if (distance > max) { dx = dx / distance * max; dy = dy / distance * max; }
  joystickVector = { x: dx / max, y: dy / max };
  joystickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
}
joystick.addEventListener('pointerdown', event => {
  if (!buddyActive) return;
  joystickPointer = event.pointerId; joystick.setPointerCapture(event.pointerId); updateJoystick(event); event.preventDefault();
});
joystick.addEventListener('pointermove', event => { if (event.pointerId === joystickPointer) updateJoystick(event); });
function releaseJoystick(event) {
  if (event.pointerId !== joystickPointer) return;
  joystickPointer = null; joystickVector = { x: 0, y: 0 }; joystickKnob.style.transform = 'translate(0, 0)';
}
joystick.addEventListener('pointerup', releaseJoystick); joystick.addEventListener('pointercancel', releaseJoystick);
document.addEventListener('keydown', event => {
  if (!buddyActive) return;
  if (event.key === 'Escape') { event.preventDefault(); stopBuddy(); return; }
  const key = event.key.toLowerCase();
  if (['w', 'a', 's', 'd'].includes(key)) { event.preventDefault(); buddyKeys.add(key); }
});
document.addEventListener('keyup', event => { buddyKeys.delete(event.key.toLowerCase()); });
window.addEventListener('blur', () => buddyKeys.clear());
window.addEventListener('resize', () => { const bounds = buddyBounds(); buddyX = Math.min(buddyX, bounds.width); buddyY = Math.min(buddyY, bounds.height); placeBuddy(buddyX, buddyY); buddyTarget = null; });
document.addEventListener('visibilitychange', () => { if (document.hidden && buddyActive) { cancelAnimationFrame(buddyFrame); } else if (!document.hidden && buddyActive) { buddyLastTime = 0; buddyFrame = requestAnimationFrame(moveBuddy); } });
