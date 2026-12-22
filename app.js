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
    ['✏️ Sửa', '#b45309', () => run('Đang mở file…', () => show(f, li, true))],
    ['📤 Gửi', '#8b3fc4', () => run('Đang chuẩn bị file để gửi…', () => prepareShare(f, li))],
    ['🗑 Xóa', '#c0362c', async () => {
      if (await popup('Xóa "' + f.name + '"?', 'Xóa')) run('Đang xóa…', async () => { await api('delete', {id: f.id}); setTarget(null); await refresh(); say('Đã chuyển vào thùng rác.'); });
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

const plain = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
function search() {
  for (const li of $('files').querySelectorAll('li'))
    li.hidden = !plain(li.querySelector('b').textContent).includes(plain($('search').value.trim()));
}
$('search').oninput = search;

function setTarget(f) {
  target = f;
  $('target').textContent = f ? (f.label || 'Đang bổ sung vào') + ': ' + f.name : '';
  $('cancel').hidden = !f;
  $('name').hidden = !!f;
  $('upload').textContent = !f ? '☁️\nLưu Drive' : f.replace ? '☁️\nThay trang' : f.label ? '☁️\nChèn trang' : '☁️\nLưu thêm';
}
$('cancel').onclick = () => setTarget(null);

async function show(f, li, editable) {
  const {data} = await api('get', {id: f.id});
  const doc = await pdfjsLib.getDocument({data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), isEvalSupported: false}).promise;
  document.querySelector('.viewer')?.remove();
  const box = Object.assign(document.createElement('section'), {className: 'viewer'});
  const close = Object.assign(document.createElement('button'), {textContent: '✖ Đóng', onclick: () => box.remove()});
  const sheets = Object.assign(document.createElement('div'), {className: 'sheets'});
  box.append(close, sheets);
  const turns = [];
  let picked = null;
  const order = () => [...sheets.children].map(x => +x.dataset.from);
  const moved = () => order().some((from, n) => from !== n);
  const dirty = () => moved() || turns.some(t => t % 360);
  const pick = sheet => {
    picked?.style.removeProperty('outline');
    picked = sheet;
    sheet.style.outline = '4px solid var(--c)';
  };
  const move = step => {
    if (!picked) return say('Hãy bấm chọn một trang trước.');
    const other = step < 0 ? picked.previousElementSibling : picked.nextElementSibling;
    if (!other) return;
    step < 0 ? other.before(picked) : other.after(picked);
    [...sheets.children].forEach((x, n) => x.firstChild.textContent =
      'Trang ' + (n + 1) + ' / ' + doc.numPages + (+x.dataset.from === n ? '' : ' · trước là trang ' + (+x.dataset.from + 1)));
    picked.focus({preventScroll: true});
    picked.scrollIntoView({block: 'nearest'});
  };
  if (editable) close.onclick = async () => {
    if (!dirty() || await popup('Thay đổi chưa được lưu. Đóng mà không lưu?', 'Không lưu')) box.remove();
  };
  if (editable) {
    const tools = Object.assign(document.createElement('div'), {className: 'bar'});
    const rename = Object.assign(document.createElement('button'), {textContent: '🔤 Đổi tên', onclick: async () => {
      const name = await popup('Tên mới', 'Đổi tên', f.name.replace(/\.pdf$/i, ''));
      if (name?.trim()) run('Đang đổi tên…', async () => { await api('rename', {id: f.id, name: name.trim()}); setTarget(null); await refresh(); say('Đã đổi tên.'); });
    }});
    const save = Object.assign(document.createElement('button'), {textContent: '💾 Lưu thay đổi', onclick: () => {
      if (sheets.children.length < doc.numPages) return say('Hãy đợi tải xong các trang.');
      if (!dirty()) return say('Chưa có thay đổi nào.');
      run('Đang lưu…', async () => {
        const pdfDoc = await PDFLib.PDFDocument.load(data);
        pdfDoc.getPages().forEach((p, i) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[i] || 0)) % 360)));
        let result = pdfDoc;
        if (moved()) {
          result = await PDFLib.PDFDocument.create();
          (await result.copyPages(pdfDoc, order())).forEach(p => result.addPage(p));
        }
        await api('save', {id: f.id, data: await result.saveAsBase64()});
        setTarget(null); await refresh(); say('Đã lưu.');
      });
    }});
    rename.style.setProperty('--b', '#2563c9');
    save.style.setProperty('--b', '#0b7a6e');
    const up = Object.assign(document.createElement('button'), {textContent: '⬆️ Lên', onclick: () => move(-1)});
    const down = Object.assign(document.createElement('button'), {textContent: '⬇️ Xuống', onclick: () => move(1)});
    up.style.setProperty('--b', '#8b3fc4');
    down.style.setProperty('--b', '#b45309');
    tools.append(up, down, rename, save);
    box.prepend(tools);
  }
  li.append(box);
  say('');
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const canvas = document.createElement('canvas');
    const render = () => {
      const rotation = (page.rotate + (turns[i - 1] || 0)) % 360;
      const scale = 1200 / page.getViewport({scale: 1, rotation}).width;
      const viewport = page.getViewport({scale, rotation});
      canvas.width = viewport.width; canvas.height = viewport.height;
      return page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
    };
    const sheet = document.createElement('div');
    sheet.dataset.from = i - 1;
    sheet.append(Object.assign(document.createElement('p'), {textContent: 'Trang ' + i + ' / ' + doc.numPages}));
    sheets.append(sheet);
    if (editable) {
      sheet.tabIndex = 0;
      sheet.onclick = () => pick(sheet);
      sheet.onkeydown = e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault(); pick(sheet); move(e.key === 'ArrowUp' ? -1 : 1);
      };
    }
    if (editable) {
      const turn = Object.assign(document.createElement('div'), {className: 'turn'});
      const button = Object.assign(document.createElement('button'), {textContent: '🔄 Xoay trang ' + i});
      button.onclick = async () => {
        button.disabled = true;
        turns[i - 1] = (turns[i - 1] || 0) + 90;
        await render();
        button.disabled = false;
      };
      const remove = Object.assign(document.createElement('button'), {textContent: '🗑 Xóa trang ' + i});
      remove.onclick = async () => {
        if (moved()) return say('Hãy lưu thứ tự trang trước.');
        if (doc.numPages < 2) return say('File chỉ còn 1 trang. Hãy dùng nút Xóa trên thẻ file.');
        if (!await popup('Xóa trang ' + i + ' của "' + f.name + '"?', 'Xóa')) return;
        run('Đang xóa trang…', async () => {
          const pdfDoc = await PDFLib.PDFDocument.load(data);
          pdfDoc.getPages().forEach((p, n) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[n] || 0)) % 360)));
          pdfDoc.removePage(i - 1);
          await api('save', {id: f.id, data: await pdfDoc.saveAsBase64()});
          setTarget(null); await refresh(); say('Đã xóa trang ' + i + '.');
        });
      };
      // Chọn vị trí trước, quét/chụp sau, rồi bấm nút lưu màu tím
      const place = (text, at, replace, label) => Object.assign(document.createElement('button'), {textContent: text, onclick: () => {
        if (moved()) return say('Hãy lưu thứ tự trang trước.');
        setTarget({...f, at, replace, label, turns: [...turns]});
        box.remove();
        scrollTo(0, 0);
        say(label + '. Hãy quét hoặc chọn ảnh, rồi bấm nút lưu màu tím.');
      }});
      const trim = Object.assign(document.createElement('button'), {textContent: '✂️ Cắt lại', onclick: async () => {
        if (moved()) return say('Hãy lưu thứ tự trang trước.');
        const rotation = (page.rotate + (turns[i - 1] || 0)) % 360;
        const base = page.getViewport({scale: 1, rotation});
        const viewport = page.getViewport({scale: CFG.MAX_OUTPUT / Math.max(base.width, base.height), rotation});
        const image = Object.assign(document.createElement('canvas'), {width: Math.round(viewport.width), height: Math.round(viewport.height)});
        await page.render({canvasContext: image.getContext('2d'), viewport}).promise;
        src = image;
        reset();
        pts = [[0, 0], [image.width, 0], [image.width, image.height], [0, image.height]];
        $('filter').value = 'color';
        $('add').textContent = '✅\nLưu vùng cắt';
        draw();
        recrop = {id: f.id, data, at: i - 1, turns: [...turns], box};
      }});
      turn.append(trim, button, remove,
        place('⬆️ Chèn trước', i - 1, false, 'Chèn vào trước trang ' + i),
        place('⬇️ Chèn sau', i, false, 'Chèn vào sau trang ' + i),
        place('🔁 Thay trang ' + i, i - 1, true, 'Thay trang ' + i));
      sheet.append(turn);
    }
    sheet.append(canvas);
    await render();
  }
}

// Máy tính: chụp màn hình rồi kéo chọn vùng, giống Snipping Tool
const shot = $('shot'), sx = shot.getContext('2d'), full = document.createElement('canvas');
let start = null, end = null;

// Chia sẻ màn hình một lần, mở trang cần lấy, rồi mới bấm chụp
let stream = null, video = null, float = null;
const canFloat = 'documentPictureInPicture' in window;
const button = (text, onclick) => Object.assign(document.createElement('button'), {textContent: text, onclick});
let floatReady = null; // cập nhật nút nổi khi đã chia sẻ xong

function countdown() {
  say('Hãy chuyển sang trang cần chụp. Sẽ chụp sau 5 giây…');
  setTimeout(grab, 5000);
}

function stopShare() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  float?.close();
  shootLabel('✂️\nCắt hình');
}

const shootLabel = text => { if (desktop) $('shoot').querySelector('span').textContent = text; };

async function snip() {
  if (stream?.active) return canFloat ? openFloat() : countdown();
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: {displaySurface: 'monitor', width: {ideal: 3840}, height: {ideal: 2160}}
    });
    stream.getVideoTracks()[0].onended = () => { stream = null; float?.close(); shootLabel('✂️\nCắt hình'); };
    video = Object.assign(document.createElement('video'), {srcObject: stream, muted: true});
    await video.play();
  } catch (e) {
    stopShare();
    return say(e.name === 'NotAllowedError' ? 'Bạn chưa chọn màn hình để chia sẻ.' : 'Chưa chụp được màn hình (' + e.name + ').');
  }
  if (!canFloat) return countdown();
  // Trình duyệt chỉ cho mở nút nổi ngay sau cú bấm; chọn màn hình quá lâu thì cần bấm thêm 1 lần
  if (!await openFloat()) {
    shootLabel('➕\nMở nút nổi');
    say('Đã chia sẻ. Bấm "Mở nút nổi" để bắt đầu quét.');
  }
}

// Cửa sổ nổi kiểu Snipping Tool: + để quét, kéo chọn vùng, Lưu vào app
const SMALL = [260, 150];
async function openFloat() {
  if (float) { float.focus(); return true; }
  try {
    float = await documentPictureInPicture.requestWindow({width: SMALL[0], height: SMALL[1]});
  } catch (e) {
    return false;
  }
  shootLabel('✂️\nCắt hình');
  const win = float, doc = win.document;
  const el = (tag, css, props) => {
    const node = Object.assign(doc.createElement(tag), props);
    node.style.cssText = css;
    return node;
  };
  doc.body.style.cssText = 'margin:0;padding:8px;font:14px system-ui;text-align:center;background:#10201f;color:#fff';
  const btn = (text, color, onclick) =>
    el('button', 'flex:1;padding:8px 4px;border:0;border-radius:8px;color:#fff;background:' + color, {textContent: text, onclick});
  const bar = el('div', 'display:flex;gap:6px');
  const info = el('p', 'margin:6px 0');
  const canvas = el('canvas', 'max-width:100%;max-height:calc(100vh - 90px);cursor:crosshair;touch-action:none');
  const cx = canvas.getContext('2d');
  let from = null, area = null, asking = false;

  const resize = (w, h) => { try { win.resizeTo(w, h); } catch (e) {} };
  const hint = () => {
    if (!stream?.active || !video?.videoWidth) return 'Đang chờ bạn chọn màn hình…';
    const kind = stream.getVideoTracks()[0].getSettings().displaySurface;
    return kind && kind !== 'monitor' ? 'Chỉ quét được trong tab/cửa sổ đã chọn. Muốn quét mọi nơi: bấm Dừng rồi chọn Toàn bộ màn hình.'
      : 'Bấm + để quét, hoặc Win+Shift+S rồi Ctrl+V vào đây.';
  };
  const idle = message => {
    from = area = null; asking = false; drop.textContent = '✖ Bỏ';
    canvas.hidden = true; save.hidden = drop.hidden = true; plus.hidden = stop.hidden = false;
    info.textContent = message || hint();
    resize(...SMALL);
  };
  const keep = () => { addPage(crop(area)); idle('✅ Đã lưu trang ' + pages.length + '. Bấm + để quét tiếp.'); };

  const plus = btn('➕ Quét', '#0b7a6e', () => {
    if (!stream?.active) return;
    full.width = canvas.width = video.videoWidth;
    full.height = canvas.height = video.videoHeight;
    full.getContext('2d').drawImage(video, 0, 0);
    cx.drawImage(full, 0, 0);
    plus.hidden = stop.hidden = true; drop.hidden = canvas.hidden = false;
    info.textContent = 'Kéo chuột chọn vùng. Muốn to hơn thì kéo rộng cửa sổ này.';
    resize(Math.round(screen.availWidth * .8), Math.round(screen.availHeight * .8));
  });
  const save = btn('💾 Lưu', '#2563c9', keep);
  const drop = btn('✖ Bỏ', '#c0362c', () => {
    if (!area || asking) return idle();
    asking = true;
    drop.textContent = '✖ Không lưu';
    info.textContent = '⚠️ Vùng này chưa lưu. Bạn có muốn lưu không?';
  });
  const stop = btn('⛔ Dừng', '#b45309', stopShare);

  const point = e => {
    const r = canvas.getBoundingClientRect();
    return [Math.max(0, Math.min(canvas.width, (e.clientX - r.left) * canvas.width / r.width)),
      Math.max(0, Math.min(canvas.height, (e.clientY - r.top) * canvas.height / r.height))];
  };
  canvas.onpointerdown = e => {
    from = point(e); area = null; asking = false;
    save.hidden = true; drop.textContent = '✖ Bỏ';
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e => {
    if (!from) return;
    const [x, y] = point(e);
    area = [Math.min(x, from[0]), Math.min(y, from[1]), Math.abs(x - from[0]), Math.abs(y - from[1])];
    cx.drawImage(full, 0, 0);
    cx.strokeStyle = '#ff2d55';
    cx.lineWidth = canvas.width / 400;
    cx.strokeRect(...area);
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    from = null;
    if (area && (area[2] < 20 || area[3] < 20)) area = null;
    save.hidden = !area;
  };

  bar.append(plus, save, drop, stop);
  doc.body.append(bar, info, canvas);
  idle();
  floatReady = () => { if (canvas.hidden) idle(); };
  // Dán vùng vừa cắt bằng Win+Shift+S: lưu luôn thành một trang
  doc.addEventListener('paste', async e => {
    const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
    if (!file || !canvas.hidden) return;
    e.preventDefault();
    const image = await createImageBitmap(file);
    full.width = image.width; full.height = image.height;
    full.getContext('2d').drawImage(image, 0, 0);
    addPage(crop([0, 0, image.width, image.height]));
    idle('✅ Đã lưu trang ' + pages.length + '.');
  });
  // Đóng cửa sổ khi chưa lưu: hỏi lại trong ứng dụng
  win.addEventListener('pagehide', () => {
    float = floatReady = null;
    if (area) askLater(crop(area));
  });
  return true;
}

function crop([x, y, w, h]) {
  const k = Math.min(1, CFG.MAX_OUTPUT / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), {width: Math.round(w * k), height: Math.round(h * k)});
  c.getContext('2d').drawImage(full, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}

function addPage(c) {
  pages.push({data: c.toDataURL('image/jpeg', CFG.JPEG_QUALITY), w: c.width, h: c.height, src: c,
    pts: [[0, 0], [c.width, 0], [c.width, c.height], [0, c.height]], mode: 'color'});
  list();
}

function askLater(c) {
  const box = document.createElement('dialog');
  const done = () => { box.close(); box.remove(); };
  box.append(Object.assign(document.createElement('p'), {textContent: 'Vùng vừa quét chưa được lưu. Bạn có muốn lưu không?'}),
    c, button('💾 Lưu', () => { addPage(c); done(); }), button('✖ Không lưu', done));
  box.oncancel = e => e.preventDefault();
  document.body.append(box);
  box.showModal();
}

// Nhắc khi đóng trang mà còn trang chưa lưu Drive
addEventListener('beforeunload', e => { if (pages.length) e.preventDefault(); });

function grab() {
  if (!stream?.active) return say('Đã ngừng chia sẻ màn hình. Hãy bấm Cắt hình lại.');
  full.width = shot.width = video.videoWidth;
  full.height = shot.height = video.videoHeight;
  full.getContext('2d').drawImage(video, 0, 0);
  sx.drawImage(full, 0, 0);
  if (!$('snipper').open) $('snipper').showModal();
  say('Đã chụp. Kéo chuột để chọn vùng.');
  window.focus();
}

// Dán ảnh bằng Ctrl+V (ví dụ sau khi cắt bằng Win+Shift+S)
document.addEventListener('paste', async e => {
  const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
  if (!file || $('app').hidden) return;
  e.preventDefault();
  const before = src;
  await load({target: {files: [file], value: ''}});
  if (src === before) return;
  pts = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]];
  $('filter').value = 'color';
  draw();
});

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
  $('snipper').close();
  reset();
  pts = [[0, 0], [w, 0], [w, h], [0, h]];
  $('filter').value = 'color';
  draw();
};
$('snipCancel').onclick = () => $('snipper').close();
if (desktop) {
  $('shoot').querySelector('span').textContent = '✂️\nCắt hình';
  $('shoot').onclick = e => { e.preventDefault(); snip(); };
}

$('upload').onclick = async () => {
  const added = pdf();
  if (!added) return;
  if (target?.replace && !await popup(target.label + ' bằng ' + pages.length + ' trang vừa quét?', 'Thay')) return;
  run('Đang lưu…', async () => {
    let data = added.output('datauristring').split(',')[1];
    if (target) {
      const old = await api('get', {id: target.id});
      const merged = await PDFLib.PDFDocument.load(old.data);
      const extra = await PDFLib.PDFDocument.load(data);
      const {at = merged.getPageCount(), replace, turns = []} = target;
      merged.getPages().forEach((p, n) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[n] || 0)) % 360)));
      const copies = await merged.copyPages(extra, extra.getPageIndices());
      copies.forEach((p, n) => merged.insertPage(at + n, p));
      if (replace) merged.removePage(at + copies.length); // trang cũ đã bị đẩy xuống sau trang mới
      data = await merged.saveAsBase64();
    }
    await api('save', {data, id: target?.id, name: fileName().replace(/\.pdf$/, '')});
    pages = []; list(); $('name').value = ''; setTarget(null);
    await refresh();
    say('Đã lưu.');
  });
};

$('pass').onkeydown = e => { if (e.key === 'Enter') $('login').click(); };
$('login').onclick = () => run('Đang đăng nhập…', async () => {
  password = $('pass').value;
  await refresh();
  $('gate').hidden = true; $('app').hidden = false; $('pass').value = '';
  say('');
});

// Cắt lại một trang của file đã lưu
let recrop = null;
const baseReset = reset, baseAdd = $('add').onclick, baseQuit = $('quit').onclick;
reset = () => { recrop = null; baseReset(); }; // mở ảnh khác thì thôi cắt lại
$('quit').onclick = () => { recrop = null; baseQuit(); };
$('add').onclick = () => {
  if (!recrop) return baseAdd();
  const {id, data, at, turns, box} = recrop;
  const image = scan($('filter').value);
  run('Đang lưu vùng cắt…', async () => {
    const pdfDoc = await PDFLib.PDFDocument.load(data);
    pdfDoc.getPages().forEach((p, n) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[n] || 0)) % 360)));
    const size = [595, 595 * image.height / image.width];
    const jpg = await pdfDoc.embedJpg(image.toDataURL('image/jpeg', CFG.JPEG_QUALITY));
    pdfDoc.insertPage(at, size).drawImage(jpg, {x: 0, y: 0, width: size[0], height: size[1]});
    pdfDoc.removePage(at + 1); // bỏ trang cũ
    await api('save', {id, data: await pdfDoc.saveAsBase64()});
    recrop = null;
    $('editor').hidden = true;
    box.remove();
    setTarget(null);
    await refresh();
    say('Đã cắt lại trang ' + (at + 1) + '.');
  });
};
