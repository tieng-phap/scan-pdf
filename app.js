const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.worker.min.js';
let password = '', target = null;

async function api(action, body = {}) {
  const url = (CFG.APPS_SCRIPT_URL || '').trim();
  if (!url.endsWith('/exec')) throw new Error('Chưa điền URL /exec vào APPS_SCRIPT_URL trong config.js');
  const res = await fetch(url, {
    signal: AbortSignal.timeout(60000),
    method: 'POST',
    headers: {'Content-Type': 'text/plain;charset=utf-8'},
    body: JSON.stringify({action, password, ...body})
  });
  const out = await res.json().catch(() => {
    throw new Error('Apps Script không trả về dữ liệu. Kiểm tra URL và quyền "Anyone" của bản triển khai');
  });
  if (!out.ok) throw new Error(out.error);
  return out;
}

// Chạy một thao tác, báo tiến trình và lỗi
async function run(message, task) {
  document.body.classList.add('busy');
  say(message);
  try { await task(); }
  catch (err) {
    console.error(err);
    say(err.name === 'TimeoutError'
      ? 'Quá 60 giây không nhận được phản hồi. Hãy thử mạng khác hoặc cửa sổ ẩn danh.'
      : 'Không thực hiện được: ' + err.message);
  }
  document.body.classList.remove('busy');
}

async function refresh() {
  const {files} = await api('list');
  $('files').replaceChildren(...files.map(row));
  if (!files.length) $('files').textContent = 'Chưa có file nào.';
  search();
}

const COLORS = ['#0b7a6e', '#2563c9', '#b45309', '#8b3fc4', '#c2355a'];
const desktop = matchMedia('(pointer: fine)').matches && !!navigator.mediaDevices?.getDisplayMedia;

function row(f, index) {
  const li = document.createElement('li');
  li.style.setProperty('--c', COLORS[index % COLORS.length]);
  li.append(Object.assign(document.createElement('b'), {textContent: f.name}),
    new Date(f.date).toLocaleString('vi-VN'));
  const bar = document.createElement('div');
  bar.className = 'bar';
  const actions = [
    ['👁 Xem', '#2563c9', () => run('Đang mở file…', () => show(f, li))],
    ['➕ Thêm', '#0b7a6e', () => { setTarget(f); scrollTo(0, 0); desktop ? snip() : $('cam').click(); }],
    ['✏️ Sửa', '#b45309', () => run('Đang mở file…', () => organizeFile(f))],
    ['📤 Gửi', '#8b3fc4', () => run('Đang chuẩn bị file để gửi…', () => prepareShare(f, li))],
    ['🗑 Xóa', '#c0362c', () => {
      if (confirm('Xóa "' + f.name + '"?')) run('Đang xóa…', async () => { await api('delete', {id: f.id}); setTarget(null); await refresh(); say('Đã chuyển vào thùng rác.'); });
    }]
  ];
  for (const [text, color, fn] of actions) {
    const button = Object.assign(document.createElement('button'), {textContent: text, onclick: fn});
    button.style.setProperty('--b', color);
    bar.append(button);
  }
  li.append(bar);
  return li;
}

// Tải file trước, rồi mới chia sẻ: trình duyệt chỉ mở bảng chia sẻ ngay sau một cú bấm
async function prepareShare(f, li) {
  const {data} = await api('get', {id: f.id});
  const file = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], f.name, {type: 'application/pdf'});
  document.querySelector('.share')?.remove();
  const bar = Object.assign(document.createElement('div'), {className: 'bar share'});
  const add = (text, color, onclick) => {
    const button = Object.assign(document.createElement('button'), {textContent: text, onclick});
    button.style.setProperty('--b', color);
    bar.append(button);
  };
  if (navigator.canShare?.({files: [file]})) add('📤 Chia sẻ ngay', '#8b3fc4', async () => {
    try { await navigator.share({files: [file]}); bar.remove(); }
    catch (e) { if (e.name !== 'AbortError') say('Không chia sẻ được. Hãy tải về rồi gửi.'); }
  });
  add('⬇️ Tải về', '#b45309', () => {
    const link = Object.assign(document.createElement('a'), {href: URL.createObjectURL(file), download: f.name});
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
  add('✖ Đóng', '#c0362c', () => bar.remove());
  li.append(bar);
  say('File đã sẵn sàng. Chọn cách gửi ngay dưới thẻ file.');
}

const bytes = data => Uint8Array.from(atob(data), c => c.charCodeAt(0));
const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
function search() {
  for (const li of $('files').querySelectorAll('li'))
    li.hidden = !plain(li.querySelector('b').textContent).includes(plain($('search').value.trim()));
}
$('search').oninput = search;

function setTarget(f) {
  target = f;
  $('target').textContent = f ? 'Đang bổ sung vào: ' + f.name : '';
  $('cancel').hidden = !f;
  $('name').hidden = !!f;
  $('upload').textContent = f ? '☁️\nLưu thêm' : '☁️\nLưu Drive';
}
$('cancel').onclick = () => setTarget(null);

async function show(f, li) {
  const {data} = await api('get', {id: f.id});
  const doc = await pdfjsLib.getDocument({data: bytes(data), isEvalSupported: false}).promise;
  document.querySelector('.viewer')?.remove();
  const box = Object.assign(document.createElement('section'), {className: 'viewer'});
  const close = Object.assign(document.createElement('button'), {textContent: '✖ Đóng', onclick: () => box.remove()});
  const sheets = Object.assign(document.createElement('div'), {className: 'sheets'});
  box.append(close, sheets);
  li.append(box);
  say('');
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const canvas = document.createElement('canvas');
    const viewport = page.getViewport({scale: 1200 / page.getViewport({scale: 1}).width});
    canvas.width = viewport.width; canvas.height = viewport.height;
    sheets.append(el('p', {textContent: 'Trang ' + i + ' / ' + doc.numPages}), canvas);
    await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
  }
}

// ===== Sửa trang: đổi chỗ, xoay, xóa bao nhiêu lần cũng được, chỉ lưu một lần khi bấm "Lưu và đóng" =====
let organizer = null; // {dirty(), close()} khi màn hình sửa trang đang mở
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

// thumb(n) trả về ảnh nhỏ của trang gốc n; big(n, turn) trả về ảnh lớn; onSave(order, name) nhận [{n, turn}, …]
function organize({title, name, count, thumb, big, saveLabel, onSave, onClose}) {
  let order = Array.from({length: count}, (_, n) => ({n, turn: 0}));
  const first = JSON.stringify(order), past = [];
  const nameBox = name === undefined ? null : el('input', {className: 'orgName', value: name, ariaLabel: 'Tên file', oninput: () => update()});
  const info = el('span', {className: 'orgInfo'});
  const undo = el('button', {textContent: '↩ Hoàn tác', onclick: () => { if (past.length) { order = JSON.parse(past.pop()); update(); } }});
  const reset = el('button', {textContent: '⟲ Làm lại từ đầu', onclick: () => change(() => { order = JSON.parse(first); })});
  const cancel = el('button', {textContent: '✖ Đóng', className: 'orgCancel', onclick: () => close()});
  const save = el('button', {textContent: saveLabel, className: 'orgSave'});
  const grid = el('div', {className: 'orgGrid'});
  const box = el('section', {className: 'organizer', role: 'dialog', ariaLabel: title},
    el('header', {}, nameBox || el('strong', {className: 'orgName', textContent: title}), info),
    el('p', {className: 'orgHint', textContent: 'Kéo trang để đổi chỗ (điện thoại: nhấn giữ rồi kéo). Bấm vào trang để xem lớn. Chưa có gì được lưu cho đến khi bạn bấm nút lưu.'}),
    grid, el('footer', {}, undo, reset, cancel, save));

  const newName = () => nameBox ? nameBox.value.trim() : name;
  const moved = () => JSON.stringify(order) !== first;
  const dirty = () => moved() || (!!nameBox && newName() !== name);

  function change(fn) {
    const before = JSON.stringify(order);
    fn();
    if (JSON.stringify(order) !== before) past.push(before);
    update();
  }
  const indexOf = n => order.findIndex(o => o.n === n);
  const moveTo = (n, to) => change(() => {
    const [item] = order.splice(indexOf(n), 1);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, item);
  });

  // Mỗi trang gốc có một thẻ, dùng lại suốt quá trình sửa
  const cards = Array.from({length: count}, (_, n) => {
    const pic = el('div', {className: 'orgPic', textContent: '…'});
    const at = el('input', {type: 'number', min: 1, inputMode: 'numeric', title: 'Gõ vị trí mới rồi nhấn Enter', ariaLabel: 'Vị trí của trang',
      onchange: () => { const to = parseInt(at.value, 10); to ? moveTo(n, to - 1) : update(); }});
    const from = el('small');
    const b = (text, label, fn, cls = '') => el('button', {textContent: text, title: label, ariaLabel: label, className: cls, onclick: fn});
    const left = b('◀', 'Chuyển lên trước', () => moveTo(n, indexOf(n) - 1));
    const right = b('▶', 'Chuyển ra sau', () => moveTo(n, indexOf(n) + 1));
    const card = el('div', {className: 'orgCard'}, pic, el('div', {className: 'orgPos'}, 'Trang ', at, from),
      el('div', {className: 'orgBtns'}, left,
        b('🔄', 'Xoay 90°', () => change(() => { const o = order[indexOf(n)]; o.turn = (o.turn + 90) % 360; })),
        b('🗑', 'Xóa trang này', () => {
          if (order.length < 2) return say('Phải còn ít nhất 1 trang.');
          change(() => { order.splice(indexOf(n), 1); });
        }, 'orgDel'), right));
    card.dataset.n = n;
    return {card, pic, at, from, left, right};
  });

  function update() {
    const want = order.map(o => cards[o.n].card);
    if (want.length !== grid.children.length || want.some((c, i) => grid.children[i] !== c)) {
      const top = grid.scrollTop; grid.replaceChildren(...want); grid.scrollTop = top;
    }
    order.forEach(({n, turn}, i) => {
      const c = cards[n];
      c.at.value = i + 1; c.at.max = order.length;
      c.from.textContent = i === n ? '' : 'trang cũ ' + (n + 1);
      c.left.disabled = !i; c.right.disabled = i === order.length - 1;
      c.pic.style.setProperty('--turn', turn + 'deg');
    });
    const gone = count - order.length;
    info.textContent = order.length + ' trang' + (gone ? ', sẽ xóa ' + gone : '') + (dirty() ? ' · Chưa lưu' : '');
    undo.disabled = !past.length; reset.disabled = !moved(); save.disabled = !dirty() || !(newName() ?? 'x');
  }

  // ----- Kéo thả bằng chuột hoặc ngón tay -----
  let press = null, hold = 0, dragged = false;
  function lift() {
    const {card, x, y} = press, r = card.getBoundingClientRect();
    press.dx = x - r.left; press.dy = y - r.top;
    press.ghost = card.cloneNode(true);
    const from = card.querySelector('.orgPic').firstElementChild, copy = press.ghost.querySelector('canvas');
    if (from && copy) copy.getContext('2d').drawImage(from, 0, 0); // canvas nhân bản bị trống nên vẽ lại
    press.ghost.className = 'orgCard orgGhost';
    press.ghost.style.width = r.width + 'px';
    box.append(press.ghost);
    card.classList.add('orgHole');
    dragged = true;
    follow(); requestAnimationFrame(autoScroll);
  }
  function follow() {
    press.ghost.style.transform = 'translate(' + (press.x - press.dx) + 'px,' + (press.y - press.dy) + 'px) rotate(2deg)';
    const over = document.elementFromPoint(press.x, press.y)?.closest('.orgCard');
    if (!over || over === press.card || over.parentNode !== grid) return;
    const all = [...grid.children];
    all.indexOf(press.card) < all.indexOf(over) ? over.after(press.card) : over.before(press.card);
  }
  function autoScroll() {
    if (!press?.ghost) return;
    const r = grid.getBoundingClientRect(), edge = 70;
    const step = press.y < r.top + edge ? -10 : press.y > r.bottom - edge ? 10 : 0;
    if (step) { grid.scrollTop += step; follow(); }
    requestAnimationFrame(autoScroll);
  }
  function drop(keep) {
    clearTimeout(hold);
    if (press?.ghost) {
      press.ghost.remove(); press.card.classList.remove('orgHole');
      const byN = new Map(order.map(o => [o.n, o])), result = [...grid.children].map(c => byN.get(+c.dataset.n));
      keep ? change(() => { order = result; }) : update();
    }
    press = null;
  }
  grid.onpointerdown = e => {
    const pic = e.target.closest('.orgPic');
    dragged = false;
    if (!pic || e.button || press) return;
    press = {card: pic.parentNode, id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY};
    if (e.pointerType === 'mouse') e.preventDefault();
    else hold = setTimeout(() => { if (press) { lift(); navigator.vibrate?.(15); } }, 300);
  };
  const onMove = e => {
    if (!press || e.pointerId !== press.id) return;
    press.x = e.clientX; press.y = e.clientY;
    if (press.ghost) return follow();
    if (Math.hypot(press.x - press.x0, press.y - press.y0) < 7) return;
    if (e.pointerType === 'mouse') lift(); else { clearTimeout(hold); press = null; } // đang cuộn trang
  };
  const onUp = e => { if (press && e.pointerId === press.id) drop(e.type === 'pointerup'); };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp);
  grid.addEventListener('touchmove', e => { if (press?.ghost) e.preventDefault(); }, {passive: false});
  grid.oncontextmenu = e => { if (e.target.closest('.orgPic')) e.preventDefault(); };

  // ----- Xem lớn -----
  let zoomed = null;
  grid.onclick = async e => {
    const pic = e.target.closest('.orgPic');
    if (!pic || dragged || zoomed) return;
    const n = +pic.parentNode.dataset.n;
    const mine = zoomed = el('div', {className: 'orgZoom', onclick: unzoom}, el('button', {textContent: '✖ Đóng xem lớn'}), el('p', {textContent: 'Đang mở trang…'}));
    box.append(mine);
    try { mine.lastChild.replaceWith(await big(n, order[indexOf(n)].turn)); }
    catch (err) { console.error(err); mine.lastChild.textContent = 'Không mở được trang này.'; }
  };
  function unzoom() { zoomed?.remove(); zoomed = null; }

  const onKey = e => { if (e.key === 'Escape') press ? drop(false) : zoomed ? unzoom() : close(); };
  addEventListener('keydown', onKey);
  function close(force) {
    if (document.body.classList.contains('busy') && !force) return;
    if (!force && dirty() && !confirm('Đóng mà không lưu? Mọi thay đổi sẽ mất.')) return;
    clearTimeout(hold); press = null;
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp);
    removeEventListener('keydown', onKey);
    box.remove(); document.body.classList.remove('locked');
    organizer = null;
    onClose?.();
  }
  save.onclick = () => {
    const gone = count - order.length;
    if (gone && !confirm('Lưu và xóa hẳn ' + gone + ' trang?')) return;
    run('Đang lưu…', async () => {
      const done = await onSave(order, newName(), moved());
      close(true);
      say(done);
    });
  };

  organizer = {dirty, close};
  document.body.append(box); document.body.classList.add('locked');
  update();
  (async () => {
    for (let n = 0; n < count && box.isConnected; n++) {
      try { cards[n].pic.replaceChildren(await thumb(n)); }
      catch (err) { if (box.isConnected) { console.error(err); cards[n].pic.textContent = 'Không xem được'; } }
    }
  })();
}

// Sửa file đã lưu trên Drive
async function organizeFile(f) {
  const {data} = await api('get', {id: f.id});
  const doc = await pdfjsLib.getDocument({data: bytes(data), isEvalSupported: false}).promise;
  const draw = async (n, width, turn = 0) => {
    const page = await doc.getPage(n + 1), rotation = (page.rotate + turn) % 360;
    const viewport = page.getViewport({scale: width / page.getViewport({scale: 1, rotation}).width, rotation});
    const canvas = el('canvas', {width: viewport.width, height: viewport.height});
    await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
    return canvas;
  };
  const name = f.name.replace(/\.pdf$/i, '');
  say('');
  organize({
    title: f.name, name, count: doc.numPages, saveLabel: '💾 Lưu và đóng',
    thumb: n => draw(n, 320), big: (n, turn) => draw(n, 1400, turn), onClose: () => doc.destroy(),
    onSave: async (order, newName, moved) => {
      if (moved) {
        const old = await PDFLib.PDFDocument.load(data), out = await PDFLib.PDFDocument.create();
        (await out.copyPages(old, order.map(o => o.n))).forEach((p, i) => {
          p.setRotation(PDFLib.degrees((p.getRotation().angle + order[i].turn) % 360));
          out.addPage(p);
        });
        await api('save', {id: f.id, data: await out.saveAsBase64()});
      }
      if (newName !== name) await api('rename', {id: f.id, name: newName});
      setTarget(null);
      try { await refresh(); }
      catch (err) { console.error(err); return 'Đã lưu, nhưng chưa tải lại được danh sách file.'; }
      return 'Đã lưu tất cả thay đổi.';
    }
  });
}

// Sắp xếp các trang vừa quét, chưa lưu
$('arrange').onclick = () => {
  const before = [...pages];
  const picture = async (p, turn) => {
    const img = new Image(); img.src = p.data; await img.decode();
    const side = turn % 180, c = el('canvas', {width: side ? p.h : p.w, height: side ? p.w : p.h}), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(turn * Math.PI / 180); x.drawImage(img, -p.w / 2, -p.h / 2);
    return c;
  };
  organize({
    title: 'Các trang vừa quét', count: before.length, saveLabel: '✅ Áp dụng và đóng',
    thumb: async n => Object.assign(new Image(), {src: before[n].data, draggable: false, alt: ''}),
    big: (n, turn) => picture(before[n], turn),
    onSave: async order => {
      const added = pages.filter(p => !before.includes(p)), result = [];
      for (const {n, turn} of order) {
        const p = {...before[n]};
        for (let t = 0; t < turn; t += 90) { // xoay cả ảnh gốc để vẫn sửa lại góc được
          const c = el('canvas', {width: p.src.height, height: p.src.width}), x = c.getContext('2d');
          x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(p.src, 0, 0);
          p.pts = [3, 0, 1, 2].map(i => [p.src.height - p.pts[i][1], p.pts[i][0]]);
          p.src = c;
        }
        if (turn) {
          const c = await picture(before[n], turn);
          p.data = c.toDataURL('image/jpeg', CFG.JPEG_QUALITY); p.w = c.width; p.h = c.height;
        }
        result.push(p);
      }
      pages = [...result, ...added]; list();
      return 'Đã cập nhật các trang. Bấm ☁️ Lưu Drive để lưu file.';
    }
  });
};

// Nhắc trước khi rời trang nếu còn thứ chưa lưu
addEventListener('beforeunload', e => { if (pages.length || organizer?.dirty()) e.preventDefault(); });

// Máy tính: chia sẻ màn hình một lần, sau đó bấm Quét nhiều lần.
// Hộp Quét/Dừng có thể tách nổi (Picture-in-Picture), mở rộng khi chọn vùng và thu nhỏ lại sau đó.
// willReadFrequently: giữ ảnh trong RAM thay vì GPU, tránh treo khi dùng ở cửa sổ nổi
const CPU = {willReadFrequently: true};
const shot = $('shot'), sx = shot.getContext('2d', CPU), full = document.createElement('canvas'), bar = $('miniBar');
let start = null, end = null, stream = null, video = null, pip = null, scanned = 0;
const SMALL = [480, 145];
const snipper = $('snipper'), barInfo = $('barInfo'), barFloat = $('barFloat');
const counter = () => scanned ? 'Đã quét ' + scanned + ' trang' : 'Sẵn sàng';
const setBar = () => barInfo.textContent = counter();
// Thông báo của ứng dụng cũng hiện trong hộp nổi, để không phải quay lại tab chính
new MutationObserver(() => { if (stream) barInfo.textContent = $('status').textContent || counter(); })
  .observe($('status'), {childList: true, characterData: true, subtree: true});
// Nếu lần trước trang bị treo khi bấm Quét thì từ nay chọn vùng ở tab chính, không phóng to cửa sổ nổi
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) { return null; } };
if (store('scanBusy')) { store('scanBusy', ''); store('scanSafe', '1'); }
const safe = !!store('scanSafe');
addEventListener('pagehide', () => store('scanBusy', ''));
const half = () => [Math.floor(screen.availWidth / 2), Math.floor(screen.availHeight / 2)];
const resizePip = (w, h) => { try { pip?.resizeTo(w, h); } catch (e) {} };

async function snip() {
  if (stream) return grab();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({video: true});
  } catch (e) {
    stream = null;
    return say('Chưa chụp được màn hình.');
  }
  video = Object.assign(document.createElement('video'), {srcObject: stream, muted: true});
  await video.play();
  stream.getVideoTracks()[0].onended = endSession;
  scanned = 0; setBar();
  bar.hidden = false;
  barFloat.hidden = !window.documentPictureInPicture;
  say('Đang chia sẻ màn hình. Chuyển sang cửa sổ cần quét rồi bấm 📸 Quét.');
  float();
}

async function float() {
  if (!window.documentPictureInPicture || pip) return;
  const [width, height] = snipper.hidden || maxed ? SMALL : half();
  try {
    // disallowReturnToOpener: ẩn nút "Back to tab" của Chrome; preferInitialWindowPlacement: không dùng lại cỡ cửa sổ cũ
    pip = await documentPictureInPicture.requestWindow({width, height, disallowReturnToOpener: true, preferInitialWindowPlacement: true});
  } catch (e) {
    pip = null;
    return say('Chưa tách nổi được. Hãy bấm nút 🪟 Nổi.');
  }
  document.querySelectorAll('style').forEach(st => pip.document.head.append(st.cloneNode(true)));
  pip.document.body.style.cssText = 'margin:0;padding:6px;max-width:none';
  pip.document.body.append(bar);
  place();
  fit();
  bar.classList.add('inpip');
  barFloat.hidden = true;
  $('barClose').hidden = false;
  pip.addEventListener('keydown', esc);
  pip.addEventListener('resize', fit);
  pip.addEventListener('pagehide', () => {
    pip = null;
    $('barClose').hidden = true;
    bar.classList.remove('inpip');
    barFloat.hidden = !stream || !window.documentPictureInPicture;
    document.body.append(bar);
    place();
    fit();
    focus(); // về tab chính
  });
}
// Đóng cửa sổ nổi và về tab chính, vẫn giữ chia sẻ màn hình để quét tiếp
$('barClose').onclick = () => { focus(); pip?.close(); };

// Chrome chỉ cho cửa sổ nổi tự rộng tối đa nửa màn hình, nên "phóng to" là mở khung chọn vùng
// đầy cửa sổ trình duyệt; "thu nhỏ" đưa về cửa sổ nổi. Lựa chọn được nhớ cho lần quét sau.
let refloat = false;
let maxed = safe || !!store('scanMax');
function place() {
  const home = pip && !maxed ? pip.document.body : document.body;
  if (snipper.parentNode !== home) home.append(snipper);
  bar.hidden = !stream || (!snipper.hidden && home.contains(bar));
  $('pipMax').hidden = !window.documentPictureInPicture || safe;
  $('pipMax').textContent = maxed ? '🗗\nThu nhỏ cửa sổ' : '🗖\nPhóng to cửa sổ';
  if (snipper.hidden || maxed) resizePip(...SMALL);
  else resizePip(...half());
}
$('pipMax').onclick = () => {
  maxed = !maxed;
  store('scanMax', maxed ? '1' : '');
  if (maxed && pip) {
    // Mỗi cú bấm Chrome chỉ cho một thao tác cửa sổ: về tab chính, tạm đóng hộp nổi, cắt xong nổi lại
    refloat = true;
    focus();
    pip.close();
  } else if (!maxed && !pip) float();
  place();
  setZoom(null);
};

// Chụp khung hình hiện tại rồi mở rộng để chọn vùng
let grabbing = false;
async function grab() {
  if (!stream || grabbing || !snipper.hidden) return;
  grabbing = true;
  store('scanBusy', '1');
  setTimeout(() => store('scanBusy', ''), 2000); // trang bị treo thì dòng này không chạy
  try {
    if (maxed && pip) focus(); // gọi ngay trong cú bấm để được phép chuyển về tab chính
    const frame = await createImageBitmap(video);
    if (!stream) return frame.close();
    full.width = shot.width = frame.width;
    full.height = shot.height = frame.height;
    full.getContext('2d', CPU).drawImage(frame, 0, 0);
    frame.close();
    sx.drawImage(full, 0, 0);
    snipper.hidden = false;
    if (maxed) place();
    setZoom(null);
    if (!maxed) setTimeout(place, 50);
  } catch (e) {
    console.error(e);
    say('Chưa chụp được khung hình. Hãy bấm Quét lại.');
  } finally { grabbing = false; }
}

// Xong hoặc hủy: thu nhỏ về hộp Quét/Dừng
function closeSnip() {
  snipper.hidden = true;
  place();
  if (refloat && !pip) float();
  refloat = false;
}

function endSession() {
  stream?.getTracks().forEach(t => t.stop());
  stream = video = null;
  snipper.hidden = true; bar.hidden = true; refloat = false;
  pip?.close();
  focus();
  say(scanned ? 'Đã quét ' + scanned + ' trang. Bấm ☁️ Lưu Drive để lưu.' : 'Đã dừng chia sẻ màn hình.');
}
$('barScan').onclick = grab;
$('barSave').onclick = async () => {
  if (!pages.length) return say('Chưa có trang nào để lưu.');
  await $('upload').onclick();
  if (!pages.length) { scanned = 0; barInfo.textContent = 'Đã lưu ✔ Quét tiếp hoặc bấm Dừng.'; }
};
// Bỏ trang cuối: bấm hai lần để tránh bấm nhầm
let undoTimer = 0;
const undoLabel = '↩ Bỏ trang cuối';
$('barUndo').onclick = () => {
  if (!pages.length) return say('Chưa có trang nào.');
  if (!undoTimer) {
    $('barUndo').textContent = '❓ Bấm lại để xóa';
    undoTimer = setTimeout(() => { undoTimer = 0; $('barUndo').textContent = undoLabel; }, 3000);
    return;
  }
  clearTimeout(undoTimer); undoTimer = 0;
  $('barUndo').textContent = undoLabel;
  pages.pop(); list();
  scanned = Math.max(0, scanned - 1); setBar();
  say('Đã bỏ trang cuối.');
};
$('barStop').onclick = endSession;
barFloat.onclick = float;

const at = e => {
  const r = shot.getBoundingClientRect();
  return [Math.max(0, Math.min(shot.width, (e.clientX - r.left) * shot.width / r.width)),
    Math.max(0, Math.min(shot.height, (e.clientY - r.top) * shot.height / r.height))];
};
shot.onpointerdown = e => { start = end = at(e); shot.setPointerCapture(e.pointerId); };
shot.onpointermove = e => {
  if (!start) return;
  end = at(e);
  sx.drawImage(full, 0, 0);
  sx.strokeStyle = '#ff2d55';
  sx.lineWidth = shot.width / 400;
  sx.strokeRect(start[0], start[1], end[0] - start[0], end[1] - start[1]);
};
shot.onpointerup = () => {
  if (!start) return;
  const x = Math.min(start[0], end[0]), y = Math.min(start[1], end[1]);
  const w = Math.round(Math.abs(end[0] - start[0])), h = Math.round(Math.abs(end[1] - start[1]));
  start = null;
  if (w < 20 || h < 20) return;
  src = Object.assign(document.createElement('canvas'), {width: w, height: h});
  src.getContext('2d').drawImage(full, x, y, w, h, 0, 0, w, h);
  pts = [[0, 0], [w, 0], [w, h], [0, h]];
  const mode = $('filter').value, c = scan(mode);
  pages.push({data: c.toDataURL('image/jpeg', CFG.JPEG_QUALITY), w: c.width, h: c.height, src, pts: pts.map(q => [...q]), mode});
  list();
  scanned++; setBar();
  closeSnip();
  say('Đã thêm trang ' + pages.length + '.');
};
$('snipCancel').onclick = closeSnip;
const esc = e => { if (e.key === 'Escape' && !snipper.hidden) closeSnip(); };
addEventListener('keydown', esc);

// null: vừa khung; số: tỉ lệ so với kích thước ảnh gốc
let zoom = null;
function setZoom(z) {
  zoom = z;
  if (z) shot.style.width = Math.round(shot.width * z) + 'px';
  else fit();
}
// Ảnh luôn co giãn theo kích thước cửa sổ, trừ khi đang phóng to ảnh bằng tay
function fit() {
  if (zoom || snipper.hidden) return;
  const area = shot.parentElement;
  shot.style.width = Math.max(50, Math.floor(Math.min(area.clientWidth, area.clientHeight * shot.width / shot.height))) + 'px';
}
addEventListener('resize', fit);
const scale = () => zoom || shot.getBoundingClientRect().width / shot.width;
$('zoomIn').onclick = () => setZoom(Math.min(4, scale() * 1.4));
$('zoomOut').onclick = () => setZoom(Math.max(.1, scale() / 1.4));
$('zoomFit').onclick = () => setZoom(null);
if (desktop) {
  $('shoot').querySelector('span').textContent = '✂️\nCắt hình';
  $('shoot').onclick = e => { e.preventDefault(); snip(); };
}

$('upload').onclick = () => {
  const added = pdf();
  if (!added) return;
  return run('Đang lưu…', async () => {
    let data = added.output('datauristring').split(',')[1];
    if (target) {
      const old = await api('get', {id: target.id});
      const merged = await PDFLib.PDFDocument.load(old.data);
      const extra = await PDFLib.PDFDocument.load(data);
      (await merged.copyPages(extra, extra.getPageIndices())).forEach(p => merged.addPage(p));
      data = await merged.saveAsBase64();
    }
    await api('save', {data, id: target?.id, name: fileName().replace(/\.pdf$/, '')});
    pages = []; list(); $('name').value = ''; setTarget(null);
    await refresh();
    say('Đã lưu.');
  });
};

// ===== Đăng nhập =====
const loginError = t => { $('loginError').textContent = t; $('pass').setAttribute('aria-invalid', t ? 'true' : 'false'); };
$('gate').onsubmit = async e => {
  e.preventDefault();
  if ($('login').disabled) return;
  if (!$('pass').value) { loginError('Hãy nhập mật khẩu.'); return $('pass').focus(); }
  loginError('');
  $('login').disabled = true; $('login').textContent = 'Đang đăng nhập…';
  password = $('pass').value;
  try {
    await refresh();
    $('gate').hidden = true; $('app').hidden = false; $('pass').value = '';
  } catch (err) {
    console.error(err);
    password = '';
    loginError(err.name === 'TimeoutError' ? 'Quá 60 giây không nhận được phản hồi. Hãy thử lại hoặc đổi mạng.'
      : err instanceof TypeError ? 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.' : err.message);
    $('pass').select();
  }
  $('login').disabled = false; $('login').textContent = 'Đăng nhập';
};
$('pass').oninput = () => loginError('');
$('peek').onclick = () => {
  const show = $('pass').type === 'password';
  $('pass').type = show ? 'text' : 'password';
  $('peek').textContent = show ? 'Ẩn' : 'Hiện';
  $('peek').setAttribute('aria-pressed', show);
};
// Tải lại trang để xóa mật khẩu khỏi bộ nhớ; trình duyệt tự nhắc nếu còn trang chưa lưu
$('logout').onclick = () => location.reload();
