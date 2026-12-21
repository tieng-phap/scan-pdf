const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'pdf.worker.min.js';
let password = '', target = null;

async function api(action, body = {}) {
  const url = (CFG.APPS_SCRIPT_URL || '').trim();
  if (!url.endsWith('/exec')) throw new Error('Chưa điền URL /exec vào APPS_SCRIPT_URL trong config.js');
  const res = await fetch(url, {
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
  catch (err) { say('Không thực hiện được: ' + err.message); }
  document.body.classList.remove('busy');
}

async function refresh() {
  const {files} = await api('list');
  $('files').replaceChildren(...files.map(row));
  if (!files.length) $('files').textContent = 'Chưa có file nào.';
}

function row(f) {
  const li = document.createElement('li');
  li.append(Object.assign(document.createElement('b'), {textContent: f.name}),
    new Date(f.date).toLocaleString('vi-VN'));
  const bar = document.createElement('div');
  const actions = {
    'Xem': () => run('Đang mở file…', () => show(f)),
    'Thêm trang': () => { setTarget(f); $('cam').click(); },
    'Đổi tên': () => {
      const name = prompt('Tên mới', f.name.replace(/\.pdf$/i, ''));
      if (name?.trim()) run('Đang đổi tên…', async () => { await api('rename', {id: f.id, name: name.trim()}); setTarget(null); await refresh(); say('Đã đổi tên.'); });
    },
    'Xóa': () => {
      if (confirm('Xóa "' + f.name + '"?')) run('Đang xóa…', async () => { await api('delete', {id: f.id}); setTarget(null); await refresh(); say('Đã chuyển vào thùng rác.'); });
    }
  };
  for (const [text, fn] of Object.entries(actions))
    bar.append(Object.assign(document.createElement('button'), {textContent: text, onclick: fn}));
  li.append(bar);
  return li;
}

function setTarget(f) {
  target = f;
  $('target').textContent = f ? 'Đang bổ sung vào: ' + f.name : '';
  $('cancel').hidden = !f;
  $('name').hidden = !!f;
  $('upload').textContent = f ? 'Lưu trang bổ sung' : 'Lưu PDF lên Drive';
}
$('cancel').onclick = () => setTarget(null);

async function show(f) {
  const {data} = await api('get', {id: f.id});
  const doc = await pdfjsLib.getDocument({data: Uint8Array.from(atob(data), c => c.charCodeAt(0)), isEvalSupported: false}).promise;
  $('sheets').replaceChildren();
  $('viewer').showModal();
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({scale: 1200 / page.getViewport({scale: 1}).width});
    const canvas = Object.assign(document.createElement('canvas'), {width: viewport.width, height: viewport.height});
    $('sheets').append(canvas);
    await page.render({canvasContext: canvas.getContext('2d'), viewport}).promise;
  }
  say('');
}
$('close').onclick = () => $('viewer').close();

$('upload').onclick = () => {
  const added = pdf();
  if (!added) return;
  run('Đang lưu…', async () => {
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
