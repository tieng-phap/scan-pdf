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

async function show(f, li, editable) {
  const {data} = await api('get', {id: f.id});
  const doc = await pdfjsLib.getDocument({data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), isEvalSupported: false}).promise;
  document.querySelector('.viewer')?.remove();
  const box = Object.assign(document.createElement('section'), {className: 'viewer'});
  const close = Object.assign(document.createElement('button'), {textContent: '✖ Đóng', onclick: () => box.remove()});
  const sheets = Object.assign(document.createElement('div'), {className: 'sheets'});
  box.append(close, sheets);
  const turns = [];
  if (editable) {
    const tools = Object.assign(document.createElement('div'), {className: 'bar'});
    const rename = Object.assign(document.createElement('button'), {textContent: '🔤 Đổi tên', onclick: () => {
      const name = prompt('Tên mới', f.name.replace(/\.pdf$/i, ''));
      if (name?.trim()) run('Đang đổi tên…', async () => { await api('rename', {id: f.id, name: name.trim()}); setTarget(null); await refresh(); say('Đã đổi tên.'); });
    }});
    const save = Object.assign(document.createElement('button'), {textContent: '💾 Lưu xoay trang', onclick: () => {
      if (!turns.some(t => t % 360)) return say('Chưa xoay trang nào.');
      run('Đang lưu…', async () => {
        const pdfDoc = await PDFLib.PDFDocument.load(data);
        pdfDoc.getPages().forEach((p, i) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[i] || 0)) % 360)));
        await api('save', {id: f.id, data: await pdfDoc.saveAsBase64()});
        setTarget(null); await refresh(); say('Đã lưu.');
      });
    }});
    rename.style.setProperty('--b', '#2563c9');
    save.style.setProperty('--b', '#0b7a6e');
    tools.append(rename, save);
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
    sheets.append(Object.assign(document.createElement('p'), {textContent: 'Trang ' + i + ' / ' + doc.numPages}));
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
      remove.onclick = () => {
        if (doc.numPages < 2) return say('File chỉ còn 1 trang. Hãy dùng nút Xóa trên thẻ file.');
        if (!confirm('Xóa trang ' + i + ' của "' + f.name + '"?')) return;
        run('Đang xóa trang…', async () => {
          const pdfDoc = await PDFLib.PDFDocument.load(data);
          pdfDoc.getPages().forEach((p, n) => p.setRotation(PDFLib.degrees((p.getRotation().angle + (turns[n] || 0)) % 360)));
          pdfDoc.removePage(i - 1);
          await api('save', {id: f.id, data: await pdfDoc.saveAsBase64()});
          setTarget(null); await refresh(); say('Đã xóa trang ' + i + '.');
        });
      };
      turn.append(button, remove);
      sheets.append(turn);
    }
    sheets.append(canvas);
    await render();
  }
}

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

$('login').onclick = () => run('Đang đăng nhập…', async () => {
  password = $('pass').value;
  await refresh();
  $('gate').hidden = true; $('app').hidden = false; $('pass').value = '';
  say('');
});
