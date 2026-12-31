const test=require('node:test'),a=require('node:assert/strict');require('../vault.js');
const R={'dues/2026-11':{units:[{unit:'4',paid:0}]}},P='correct-horse-battery';
test('opens with the right password',async()=>a.deepEqual(await Vault.unlock(await Vault.lock(R,P),P),R));
test('rejects a wrong password',async()=>{const f=await Vault.lock(R,P);await a.rejects(Vault.unlock(f,P+'x'))});
test('rejects a changed file',async()=>{const f=await Vault.lock(R,P);f.data=(f.data[0]==='A'?'B':'A')+f.data.slice(1);await a.rejects(Vault.unlock(f,P))});
test('no readable records in the file',async()=>a.equal(/dues|unit|paid/.test(JSON.stringify(await Vault.lock(R,P))),false));
test('refuses a short password',async()=>a.rejects(Vault.lock(R,'short')));
test('generated passwords are long and different',()=>{a.equal(Vault.password().length,19);a.notEqual(Vault.password(),Vault.password())});
