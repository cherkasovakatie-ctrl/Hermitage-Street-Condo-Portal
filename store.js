// Loads data.json, unlocks it, and gives app.js an in-memory store. Nothing is sent anywhere:
// changes reach other owners only when the repository owner uploads a new data.json.
{
const $ = i => document.getElementById(i);
let encrypted = false;
let R = {}, listeners = [], dirty = false, editing = false, last = '', clearArmed = false, ready;
const opened = new Promise(r => ready = r);
const snap = k => ({ docs: Object.keys(R).filter(p => p.split('/')[0] === k).map(p => ({ id: p.split('/')[1], data: () => R[p] })), metadata: { fromCache: false } });
const changed = () => { dirty = true; $('emsg').textContent = 'You have changes that are not saved. Choose Save encrypted file before you close this page.'; listeners.forEach(([k, f]) => f(snap(k))); };
const doc = p => ({ set: async v => { R[p] = v; changed(); }, delete: async () => { delete R[p]; changed(); } });
const db = { doc, collection: k => ({ limit() { return this; }, doc: () => doc(k + '/' + crypto.randomUUID()), onSnapshot(f) { listeners.push([k, f]); setTimeout(() => f(snap(k)), 0); } }) };
window.claude = { use: async n => { await opened; return n === 'db' ? db : { canEdit: async () => editing }; } };

const clearAll = () => { R = { 'settings/main': { name: '', units: (R['settings/main'] || {}).units || 5, sample: false } }; changed(); };
window.HOAstore = { state: () => ({ encrypted, dirty }), clear: clearAll };

function show(records) { R = records; $('gate').hidden = true; document.body.classList.remove('locked'); document.querySelector('aside').hidden = false; $('main').hidden = false; $('foot').hidden = false; ready(); }
async function load() {
  let file;
  try { const r = await fetch('data.json', { cache: 'no-cache' }); if (!r.ok) throw 0; file = await r.json(); }
  catch { $('main').hidden = false; $('status').textContent = 'The records file could not be loaded. Check your connection and reload the page.'; return; }
  if (!file.encrypted) return show(file);
  $('main').hidden = true; document.body.classList.add('locked'); document.querySelector('aside').hidden = true; $('gate').hidden = false; $('pw').focus();
  $('gform').addEventListener('submit', async e => {
    e.preventDefault(); $('gopen').disabled = true; $('gerr').textContent = '';
    try { const records = await Vault.unlock(file, $('pw').value); last = $('pw').value; $('pw').value = ''; encrypted = true; show(records); }
    catch { $('gerr').textContent = 'That password did not open the records. Check it and try again.'; }
    $('gopen').disabled = false;
  });
}
$('emode').addEventListener('click', () => {
  editing = !editing; $('etools').hidden = !editing; $('emode').textContent = editing ? 'Leave editor mode' : 'Editor mode'; HOAapp.setEdit(editing);
  if (!dirty) $('emsg').textContent = editing ? 'Changes stay on this device until the repository owner uploads the saved file to GitHub.' : '';
});
$('eset').addEventListener('click', () => HOAapp.settings());
$('eempty').addEventListener('click', () => {
  if (!clearArmed) { clearArmed = true; $('eempty').textContent = 'Clear everything on this page?'; return; }
  clearArmed = false; $('eempty').textContent = 'Clear all records';
  clearAll();
});
$('esave').addEventListener('click', () => { $('spw').value = last; $('serr').textContent = ''; $('sdlg').showModal(); });
$('scan').addEventListener('click', () => $('sdlg').close());
$('sgen').addEventListener('click', () => { $('spw').value = Vault.password(); });
$('sform').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const file = await Vault.lock(R, $('spw').value); last = $('spw').value;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' })); a.download = 'data.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    dirty = false; encrypted = true; $('sdlg').close(); HOAapp.redraw(); $('emsg').textContent = 'data.json was created. Upload it to the GitHub repository to replace the old file.';
  } catch { $('serr').textContent = 'The file was not created. Use a password of at least 16 characters.'; }
});
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
load();
}
