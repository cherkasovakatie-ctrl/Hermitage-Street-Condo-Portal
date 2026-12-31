const test=require('node:test'),a=require('node:assert/strict');require('../vault.js');
const R={'dues/2026-11':{units:[{unit:'4',paid:0}]}},A='anna-password-0001',B='boris-password-0002';
test('each person opens the file with their own password',async()=>{const f=await Vault.lock(R,{a:await Vault.person(A),b:await Vault.person(B)});const x=await Vault.unlock(f,A),y=await Vault.unlock(f,B);a.deepEqual(x.records,R);a.equal(x.id,'a');a.equal(y.id,'b')});
test('a removed person cannot open the next file, others still can',async()=>{const f=await Vault.lock(R,{a:await Vault.person(A),b:await Vault.person(B)});const {people}=await Vault.unlock(f,A);delete people.b;const g=await Vault.lock(R,people);await a.rejects(Vault.unlock(g,B));a.deepEqual((await Vault.unlock(g,A)).records,R);
 const key=f.members.find(m=>m.id==='b');await a.rejects(Vault.unlock({...g,members:[key]},B))});
test('wrong password and changed file are rejected',async()=>{const f=await Vault.lock(R,{a:await Vault.person(A)});await a.rejects(Vault.unlock(f,A+'x'));await a.rejects(Vault.unlock({...f,data:(f.data[0]==='A'?'B':'A')+f.data.slice(1)},A))});
test('no readable records in the file',async()=>a.equal(/dues|unit|paid/.test(JSON.stringify(await Vault.lock(R,{a:await Vault.person(A)}))),false));
test('refuses short passwords and a file nobody can open',async()=>{await a.rejects(Vault.person('short'));await a.rejects(Vault.lock(R,{}))});
test('generated passwords are long and different',()=>{a.equal(Vault.password().length,19);a.notEqual(Vault.password(),Vault.password())});
