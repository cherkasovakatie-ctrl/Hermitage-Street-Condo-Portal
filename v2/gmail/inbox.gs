// Runs inside the HOA's own Gmail account (script.google.com). Every 5 minutes it passes new email from residents,
// owners, vendors on file and this account itself on to the portal, with its photos and documents. For any other email, the
// portal only checks the sender's address, and the message stays here. To update the script, replace all of this text and save.
// Before you run "setup", add the key from the portal under Project Settings > Script properties, named INBOX_KEY.
const PORTAL = 'https://emrbwzulnotleulpuzib.supabase.co';
const PUBLIC_KEY = 'sb_publishable_qBZtk0mDFhiipK8mq3EjFw_rWUQM4sm'; // Safe to publish. The private key is INBOX_KEY.
const SITE = 'https://cherkasovakatie-ctrl.github.io/Hermitage-Street-Condo-Portal/portal/';
const KINDS = { '': 'auto', requests: 'request', receipts: 'receipt', documents: 'document' }, MOST_FILES = 40;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf', 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' };

function setup() {
  if (!PropertiesService.getScriptProperties().getProperty('INBOX_KEY')) throw new Error('Add INBOX_KEY under Project Settings > Script properties first.');
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('checkInbox').timeBased().everyMinutes(5).create();
  checkInbox();
}

function checkInbox() {
  const lock = LockService.getScriptLock(); if (!lock.tryLock(1000)) return console.log('Another check is still running.');
  try {
    const store = PropertiesService.getScriptProperties(), done = JSON.parse(store.getProperty('DONE') || '[]'), me = Session.getEffectiveUser().getEmail().toLowerCase(), [name, domain] = me.split('@');
    console.log(`Checking ${me || 'an unknown account'}`); if (!domain) throw new Error('Google did not say which Gmail account this is.');
    for (const tag in KINDS) {
      let sent = 0; const address = tag ? `${name}+${tag}@${domain}` : me;
      for (const thread of GmailApp.search(`to:${address} newer_than:7d`, 0, 50)) for (const message of thread.getMessages()) {
        const id = message.getId(); if (done.includes(id) || !(message.getTo() + ',' + message.getCc()).toLowerCase().includes(address)) continue;
        try { if (!tag && !wanted(message)) { done.push(id); store.setProperty('DONE', JSON.stringify(done.slice(-300))); continue; } deliver(message, KINDS[tag], me); sent++; } catch (e) { console.error(`${id}: ${e.message}`); continue; }
        done.push(id); store.setProperty('DONE', JSON.stringify(done.slice(-300)));
      }
      const spam = !tag ? 0 : GmailApp.search(`in:spam to:${address} newer_than:7d`, 0, 20).length; console.log(`${address}: ${sent} new sent to the portal${spam ? `, ${spam} in Spam. Mark them as not spam so the portal gets them` : ''}.`);
    }
  } finally { lock.releaseLock(); }
}

const senderOf = message => { const m = /<([^>]+)>/.exec(message.getFrom()); return (m ? m[1] : message.getFrom()).trim().toLowerCase(); };
function wanted(message) { return JSON.parse(call('/rest/v1/rpc/takes_email_from', { key: PropertiesService.getScriptProperties().getProperty('INBOX_KEY'), sender: senderOf(message) })) === true; }

function deliver(message, category, me) {
  const key = PropertiesService.getScriptProperties().getProperty('INBOX_KEY'), from = senderOf(message), checks = message.getHeader('Authentication-Results') || '';
  // Small pictures are almost always logos in a signature.
  const files = message.getAttachments({ includeInlineImages: true, includeAttachments: true }).filter(f => TYPES[f.getContentType()] && f.getSize() <= 20971520 && !(f.getContentType().startsWith('image/') && f.getSize() < 15000)).slice(0, MOST_FILES);
  const r = JSON.parse(call('/rest/v1/rpc/receive_email', { key, m: { category, message_id: message.getId(), received_at: message.getDate().toISOString(), from, name: message.getFrom().replace(/<.*/, '').replace(/"/g, '').trim(), subject: message.getSubject(), body: newText(message.getPlainBody()), verified: from === me || /dmarc=pass/i.test(checks), files: files.length } }));
  if (r.duplicate || r.ignored) return;
  let lost = 0;
  for (const f of files) try {
    const path = `${r.association}/inbox/${r.item}/${Utilities.getUuid()}/file.${TYPES[f.getContentType()]}`;
    send(`/storage/v1/object/documents/${path}`, f.getContentType(), f.getBytes()); call('/rest/v1/rpc/receive_email_file', { key, item: r.item, file: f.getName(), path });
  } catch (e) { lost++; console.error(e.message); }
  const unit = r.unit ? `Unit ${r.unit}` : 'Unit not known yet', about = `${unit}: ${message.getSubject() || 'No subject'}`, link = SITE + (r.unit ? '#requests' : '#inbox');
  if (r.urgent && r.board.length) GmailApp.sendEmail(r.board.join(','), `URGENT maintenance request, ${about}`, `${newText(message.getPlainBody()).slice(0, 1500)}\n\nFrom: ${from}${r.known ? '' : ' (not confirmed as a resident)'}\nFiles: ${files.length}\n\nOpen the portal: ${link}`);
  if (r.owners.length) GmailApp.sendEmail(r.owners.join(','), `Your tenant sent a maintenance request, ${about}`, `${newText(message.getPlainBody()).slice(0, 1500)}\n\nIt is in the portal, where you can add a note: ${SITE}#requests`);
  if (r.known && from !== me && (category !== 'auto' || r.filed)) message.reply(`Thank you. The HOA received your ${r.category}${files.length ? ` and ${files.length - lost} of ${files.length} files` : ''}.${r.category === 'request' ? '\n\nNobody watches this address around the clock. If someone is in danger, or there is a fire or a gas smell, call 911.' : ''}`);
}

// The new part of an email, without the older messages quoted below it.
function newText(t) { return String(t || '').split(/\r?\nOn [^\n]+(?:\r?\n[^\n]+)?wrote:\r?\n|\r?\n-{2,} ?(?:Original|Forwarded) message/i)[0].trim().slice(0, 8000); }
function call(path, body) { return send(path, 'application/json', JSON.stringify(body)); }
function send(path, contentType, payload) {
  const r = UrlFetchApp.fetch(PORTAL + path, { method: 'post', contentType, payload, headers: { apikey: PUBLIC_KEY, Authorization: 'Bearer ' + PUBLIC_KEY }, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error(`The portal answered ${r.getResponseCode()}: ${r.getContentText().slice(0, 300)}`);
  return r.getContentText();
}
