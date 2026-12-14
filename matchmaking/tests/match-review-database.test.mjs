import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { makeProfile } from '../src/profile.js';

test('private match reviews require membership and release, validate ratings, and preserve counterpart privacy', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema public,auth to anon,authenticated,service_role; grant execute on function auth.uid() to authenticated;`);
  const dir = new URL('../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file,dir),'utf8'));
  const [A,B,C] = [1,2,3].map(i => `42000000-0000-4000-8000-00000000000${i}`);
  await db.exec("insert into public.matchmaking_books(work_id,title,author) values('OL4201W','Favorite','Author'),('OL4202W','Shared read','Author'),('OL4203W','New shared read','Author')");
  for (const [i,id] of [A,B,C].entries()) {
    await db.query('insert into auth.users values($1,$2)',[id,`reader${i}@example.invalid`]);
    const p={user_id:id,...makeProfile({display_name:`Reader ${i}`,birth_date:'1994-06-15',city_id:5378538,city:'Oakland',country:'United States',intents:['friends'],favorite_book_id:'OL4201W',location_preference:'anywhere',friendship_interests:'Books and walks',instagram_handle:`reader${i}`})};
    await db.query(`insert into public.matchmaking_profiles(${Object.keys(p).join(',')}) values(${Object.keys(p).map((_,j)=>`$${j+1}`).join(',')})`,Object.values(p));
  }
  async function asUser(id,run) {
    await db.exec('set role authenticated'); await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);
    try{return await run()}finally{await db.exec('reset role')}
  }
  const get=(u,id)=>asUser(u,async()=> (await db.query('select public.get_my_matchmaking_match_review($1) data',[id])).rows[0].data);
  const save=(u,id,a=4,b=5,book='OL4202W')=>asUser(u,async()=> (await db.query('select public.save_matchmaking_match_review($1,$2,$3,$4) data',[id,a,b,book])).rows[0].data);
  const answer=(u,id,status,stars=4)=>asUser(u,async()=> (await db.query('select public.save_matchmaking_match_review($1,$2,$3,$4,$5) data',[id,stars,5,'OL4202W',status])).rows[0].data);
  const edit=(u,id,changes,stars=4,bookStars=5,book='OL4202W')=>asUser(u,async()=> (await db.query('select public.save_matchmaking_match_review($1,$2,$3,$4,p_changes => $5::jsonb) data',[id,stars,bookStars,book,JSON.stringify(changes)])).rows[0].data);
  async function pair(at) {
    const id=(await db.query("insert into public.matchmaking_matches(week_start,intent,reason,recommended_book_id,recommendation_reason) values('2026-11-02','friends','Shared shelves','OL4202W','A new shared read') returning id")).rows[0].id;
    for(const u of [A,B])await db.query("insert into public.matchmaking_match_members(match_id,week_start,user_id) values($1,'2026-11-02',$2)",[id,u]);
    if(at)await db.query('update public.matchmaking_matches set released_at=$2 where id=$1',[id,at]);return id;
  }
  const released=await pair('2000-01-01'),draft=await pair(null),future=await pair('2999-01-01');
  await t.test('anonymous, outsiders, drafts, future and malformed pairs cannot read or write',async()=>{
    for(const [u,id] of [[null,released],[C,released],[A,draft],[A,future]]){
      await assert.rejects(get(u,id),e=>e.code==='42501');await assert.rejects(save(u,id),e=>e.code==='42501');
      await assert.rejects(answer(u,id,'yes'),e=>e.code==='42501');
      await assert.rejects(edit(u,id,{feedback:'private note'}),e=>e.code==='42501');
      await assert.rejects(edit(u,id,{response_status:'no'},null,null,null),e=>e.code==='42501');
    }
    await db.exec('set role anon');try{await assert.rejects(db.query('select public.get_my_matchmaking_match_review($1)',[released]),e=>e.code==='42501')}finally{await db.exec('reset role')}
    const invalid=await pair('2000-01-01');await db.query('delete from public.matchmaking_match_members where match_id=$1 and user_id=$2',[invalid,B]);
    await assert.rejects(get(A,invalid),e=>e.code==='42501');await assert.rejects(save(A,invalid),e=>e.code==='42501');
  });
  await t.test('one editable review per member, never their counterpart’s ratings',async()=>{
    assert.equal(await get(A,released),null);const first=await save(A,released);assert.equal(first.compatibility_rating,4);assert.equal(first.book_rating,5);
    assert.equal(await get(B,released),null);await save(B,released,1,2);assert.equal((await get(A,released)).compatibility_rating,4);
    assert.deepEqual(await save(A,released),first,'identical retry preserves timestamp');await save(A,released,3,4);
    assert.equal((await get(A,released)).compatibility_rating,3);assert.equal((await get(B,released)).compatibility_rating,1);
    assert.equal((await db.query('select count(*)::int n from public.matchmaking_match_reviews where match_id=$1',[released])).rows[0].n,2);
    const response=await asUser(B,async()=> (await db.query('select public.get_my_matchmaking_introductions() data')).rows[0].data);
    assert.ok(!JSON.stringify(response).includes('compatibility_rating'));assert.ok(!JSON.stringify(response).includes('book_rating'));
  });
  await t.test('response status belongs to each reviewer and legacy saves preserve it', async () => {
    assert.equal((await get(A,released)).response_status,null);
    for (const status of ['not_contacted','no','yes']) {
      const result = await answer(A,released,status);
      assert.equal(result.response_status,status);
      assert.deepEqual(await answer(A,released,status),result,'identical retry preserves timestamp');
      assert.equal((await get(B,released)).response_status,null);
    }
    assert.equal((await save(A,released,2,4)).response_status,'yes');
    const before = await get(A,released);
    await assert.rejects(answer(A,released,'maybe',1), e => e.code === '23514');
    assert.deepEqual(await get(A,released),before,'an invalid answer rolls back the ratings too');
    const introductions = await asUser(B,async()=> (await db.query('select public.get_my_matchmaking_introductions() data')).rows[0].data);
    assert.ok(!JSON.stringify(introductions).includes('response_status'));
    const operator = await db.query('select response_status from public.matchmaking_nonreview_reviews where match_id=$1 and user_id=$2',[released,A]);
    assert.equal(operator.rows[0].response_status,'yes');
    assert.equal((await answer(A,released,null)).response_status,null);
    await asUser(B,()=>db.query('select public.block_matchmaking_member($1)',[released]));
    await assert.rejects(get(A,released),/MATCH_REVIEW_NOT_AVAILABLE/);
    await assert.rejects(answer(A,released,'no'),/MATCH_REVIEW_NOT_AVAILABLE/);
    await assert.rejects(edit(A,released,{feedback:'blocked'}),/MATCH_REVIEW_NOT_AVAILABLE/);
    await assert.rejects(edit(A,released,{response_status:'no'},null,null,null),/MATCH_REVIEW_NOT_AVAILABLE/);
    await asUser(B,()=>db.query('select public.unblock_matchmaking_member($1)',[released]));
  });
  await t.test('notes are optional, private, editable and limited to 150 Unicode code points', async () => {
    const note = '🦌'.repeat(150);
    assert.equal((await get(A,released)).feedback, null);
    const first = await edit(A,released,{feedback:note,response_status:'yes'});
    assert.equal(first.feedback, note); assert.equal(first.response_status, 'yes');
    assert.deepEqual(await edit(A,released,{feedback:note}), first);
    assert.equal((await get(B,released)).feedback, null);
    assert.equal((await save(A,released)).feedback, note);
    assert.equal((await answer(A,released,'no')).feedback, note);
    const before = await get(A,released);
    await assert.rejects(edit(A,released,{feedback:note+'a',response_status:'yes'},1), e=>e.code==='23514');
    assert.deepEqual(await get(A,released),before);
    const edited = await edit(A,released,{feedback:'  Shared interests  '});
    assert.equal(edited.feedback, 'Shared interests'); assert.equal(edited.response_status, 'no');
    const operator = await db.query('select feedback from public.matchmaking_nonreview_reviews where match_id=$1 and user_id=$2',[released,A]);
    assert.equal(operator.rows[0].feedback, edited.feedback);
    const seen = await asUser(B,()=>db.query('select public.get_my_matchmaking_introductions() data'));
    assert.ok(!JSON.stringify(seen.rows).includes('Shared interests'));
    assert.equal((await edit(A,released,{feedback:null})).feedback, null);
    assert.equal((await edit(A,released,{feedback:' \n '})).feedback, null);
  });
  await t.test('unanswered introductions accept a response alone and count only explicitly supplied stars', async t => {
    const match = await pair('2000-01-01');
    t.after(() => db.query('delete from public.matchmaking_matches where id=$1',[match]));
    for (const response of ['no', 'not_contacted']) {
      const result = await edit(A,match,{response_status:response},null,null,null);
      assert.equal(result.response_status,response);
      assert.equal(result.compatibility_rating,null);
      assert.equal(result.book_rating,null);
      assert.equal(result.recommended_book_id,null);
      assert.deepEqual(await save(A,match,null,null,null),result,'retry keeps the stored response and timestamp');
      assert.equal(await get(B,match),null);
    }
    const withBook = await edit(A,match,{feedback:'I liked the book.'},null,4);
    assert.equal(withBook.response_status,'not_contacted');
    assert.equal(withBook.book_rating,4);
    assert.equal(withBook.recommended_book_id,'OL4202W');
    for (const args of [[{},null,0,'OL4202W'],[{},null,6,'OL4202W'],[{response_status:'yes'},null,4,'OL4202W'],[{response_status:null},null,null,null]]) {
      await assert.rejects(edit(A,match,...args),/INVALID_MATCH_REVIEW_RATING/);
    }
    await assert.rejects(edit(A,match,{},null,4,'OL4203W'),/MATCH_RECOMMENDATION_CHANGED/);
    assert.deepEqual(await get(A,match),withBook);
    const replied = await edit(A,match,{response_status:'yes'},3,4);
    assert.equal(replied.compatibility_rating,3);
    assert.equal(replied.feedback,'I liked the book.');
    await assert.rejects(edit(A,match,{feedback:'stale unanswered form'},null,null,null),/INVALID_MATCH_REVIEW_RATING/);
    assert.deepEqual(await get(A,match),replied);
    const unanswered = await edit(A,match,{response_status:'no'},null,null,null);
    assert.equal(unanswered.compatibility_rating,null);
    assert.equal(unanswered.feedback,replied.feedback);
    await assert.rejects(db.query('update public.matchmaking_match_reviews set response_status=null where match_id=$1',[match]),e=>e.code==='23514');
  });
  await t.test('ratings reject invalid values and a stale or fabricated recommendation',async()=>{
    await answer(A,released,'yes');
    for(const [a,b]of [[0,3],[6,3],[null,3],[4,0],[4,6],[4,null]])await assert.rejects(save(A,released,a,b),/INVALID_MATCH_REVIEW_RATING/);
    await assert.rejects(save(A,released,3,3,'OL4203W'),/MATCH_RECOMMENDATION_CHANGED/);
    await db.query("update public.matchmaking_matches set recommended_book_id='OL4203W' where id=$1",[released]);
    await assert.rejects(save(A,released),/MATCH_RECOMMENDATION_CHANGED/);assert.equal((await save(A,released,4,2,'OL4203W')).recommended_book_id,'OL4203W');
  });
  await t.test('raw table access denied even to participants and records cascade with memberships',async()=>{
    for(const sql of ['select * from public.matchmaking_match_reviews','delete from public.matchmaking_match_reviews','update public.matchmaking_match_reviews set compatibility_rating=5'])await assert.rejects(asUser(A,()=>db.query(sql)),e=>e.code==='42501');
    await db.query('delete from public.matchmaking_match_members where match_id=$1 and user_id=$2',[released,A]);
    assert.equal((await db.query('select count(*)::int n from public.matchmaking_match_reviews where user_id=$1',[A])).rows[0].n,0);
    await assert.rejects(get(B,released),/MATCH_REVIEW_NOT_AVAILABLE/);
    await db.query('delete from public.matchmaking_matches where id=$1',[released]);assert.equal((await db.query('select count(*)::int n from public.matchmaking_match_reviews')).rows[0].n,0);
  });
});
