import {test} from 'node:test';
import assert from 'node:assert/strict';
import {palette} from '../src/palette';
test('customer palettes do not leak between instances and reject CSS injection',()=>{
 const retail=palette(k=>({accent:'#178841',accentDark:'#145A32',tint:'#EFF7EC'} as Record<string,string>)[k]);
 assert.equal(retail.accent,'#178841');
 assert.equal(palette(()=>undefined).accent,'#DA1710');
 assert.equal(palette(()=> 'red;display:none').accent,'#DA1710');
});
