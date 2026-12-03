const J = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const stamp=()=>new Date().toISOString();
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
async function pubg(env,platform,path){
  if(!env.PUBG_API_KEY)throw Error('PUBG_API_KEY 비밀키가 설정되지 않았습니다');
  // Matches are not rate-limited by PUBG; only meter player/season requests.
  const exempt=path.startsWith('matches/');
  // Shared D1 gate, deliberately conservative: max 8 requests per rolling minute.
  const gate=await env.DB.prepare("SELECT v FROM meta WHERE k='api_gate'").first();
  const now=Date.now();const arr=gate?JSON.parse(gate.v).filter(t=>now-t<60000):[];
  if(!exempt){if(arr.length>=8)throw Error('API_RATE_LIMIT: 잠시 후 다시 갱신해 주세요');
  arr.push(now);
  await env.DB.prepare("INSERT INTO meta(k,v) VALUES('api_gate',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify(arr)).run();}
  const res=await fetch(`https://api.pubg.com/shards/${platform}/${path}`,{headers:{Authorization:`Bearer ${env.PUBG_API_KEY}`,Accept:'application/vnd.api+json'}});
  if(!res.ok){
    let apiError='';
    try{const body=await res.json();apiError=String(body?.errors?.[0]?.detail||body?.errors?.[0]?.title||body?.message||'').slice(0,180)}catch(_){}
    const context=path.startsWith('players?')?'선수 닉네임 조회':'PUBG 데이터 조회';
    const detail=res.status===401?'PUBG API 인증 실패 (401)':res.status===403?'PUBG API 접근 거부 (403)':res.status===404?`${context} 실패 (PUBG API 404)`:res.status===429?'PUBG API 요청 제한 (429)':`${context} 실패 (PUBG API ${res.status})`;
    throw Error(detail+(apiError?' — '+apiError:''));
  }
  return res.json();
}
async function unitedPubg(env,path,needsAuth=true){
  if(needsAuth&&!env.PUBG_API_KEY)throw Error('PUBG_API_KEY 비밀키가 설정되지 않았습니다');
  const headers={Accept:'application/vnd.api+json','User-Agent':'JJOSAUnitedAPI/1.0'};
  if(needsAuth)headers.Authorization=`Bearer ${env.PUBG_API_KEY}`;
  const cleanPath=String(path||'').replace(/^\/+/, '');
  const res=await fetch(`https://api.pubg.com/${cleanPath}`,{headers});
  let body=null;try{body=await res.json()}catch(_){}
  if(!res.ok){
    const apiError=String(body?.errors?.[0]?.detail||body?.errors?.[0]?.title||body?.message||'').slice(0,240);
    throw Error(`PUBG Tournament API ${res.status}${apiError?' — '+apiError:''}`);
  }
  return body;
}
const UNITED_TEAMS=[
 ['VP','Virtus.pro','final'],['17','17Gaming','final'],['DNS','DN SOOPers','final'],['FLC','Falcons','final'],['MiTH','Made in Thailand','final'],['NAVI','Natus Vincere','final'],['AL',"Anyone's Legend",'final'],['S2G','S2G Esports','final'],
 ['EA','eArena','survival'],['T1','T1','survival'],['TL','Team Liquid','survival'],['4AM','Four Angry Men','survival'],['09','09','survival'],['AE','Alter Ego Esports','survival'],['BRU','Buriram United Esports','survival'],['RS','RELUCTANT SQUAD','survival'],
 ['TWIS','Twisted Minds','qualifying'],['GodL','Godlike','qualifying'],['C9','Circle Nine','qualifying'],['WOLF','Copenhagen Wolves','qualifying'],['PeRo','Petrichor Road','qualifying'],['EDG','Edward Gaming','qualifying'],['JDG','JD Gaming','qualifying'],['ACE','Acend','qualifying'],['VIT','Team Vitality','qualifying'],['DN','Divine','qualifying'],['GK','Geekay Esports','qualifying'],['FN','FN Pocheon','qualifying'],['SE','Shadow Esports','qualifying'],['SP','Sharper Esports','qualifying'],['FS','FULL SENSE','qualifying'],['APG','Alpha Gaming','qualifying']
].map((x,i)=>({tag:x[0],name:x[1],stage:x[2],symbol:'T-'+x[0].toUpperCase(),price:10000,listed:true,seed:i+1}));
function unitedTeamPayload(){return UNITED_TEAMS.map(x=>({...x,stage_label:x.stage==='final'?'그랜드 파이널 직행':x.stage==='survival'?'서바이벌 Day 1 직행':'퀄리파잉'}))}
function unitedPlayerMove(p){
 const kills=Number(p.kills||0),damage=Number(p.damage||0),assists=Number(p.assists||0),rank=Number(p.winPlace||16);
 const raw=kills*1+damage/200+assists*.3+(rank===1?2:rank<=4?1:rank>=13?-2:0)-3;
 return Number(clamp(raw,-8,12).toFixed(2));
}
function unitedTeamMove(roster,participantMap){
 const ps=(roster.participantIds||[]).map(id=>participantMap.get(id)).filter(Boolean);
 const kills=ps.reduce((a,p)=>a+Number(p.kills||0),0),damage=ps.reduce((a,p)=>a+Number(p.damage||0),0),rank=Number(roster.rank||16);
 const raw=(rank===1?8:rank===2?5:rank===3?3:rank<=5?1:rank>=16?-8:rank>=13?-5:rank>=9?-3:0)+kills*.5-3;
 return {pct:Number(clamp(raw,-10,15).toFixed(2)),kills,damage:Number(damage.toFixed(0)),rank};
}
function unitedPrice(base,pct){return Math.max(100,Math.round(Number(base||10000)*(1+Number(pct||0)/100)))}
async function unitedSchema(db){
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS united_stocks (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('team','player')), name TEXT NOT NULL, tag TEXT, team_tag TEXT, stage TEXT, price INTEGER NOT NULL DEFAULT 10000, player_id TEXT, updated TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL UNIQUE COLLATE NOCASE, balance INTEGER NOT NULL DEFAULT 1000000 CHECK(balance>=0), created TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_holdings (account_id INTEGER NOT NULL, stock_id TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0), cost_basis INTEGER NOT NULL DEFAULT 0 CHECK(cost_basis>=0), PRIMARY KEY(account_id,stock_id))"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, stock_id TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('buy','sell')), quantity INTEGER NOT NULL, price INTEGER NOT NULL, total INTEGER NOT NULL, created TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_price_ticks (id INTEGER PRIMARY KEY AUTOINCREMENT, stock_id TEXT NOT NULL, match_id TEXT NOT NULL, created TEXT NOT NULL, previous_price INTEGER NOT NULL, price INTEGER NOT NULL, change_pct REAL NOT NULL, kills INTEGER, damage INTEGER, rank INTEGER, UNIQUE(stock_id,match_id))"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_rosters (tournament_id TEXT NOT NULL, team_id TEXT NOT NULL, player_id TEXT NOT NULL, player_name TEXT NOT NULL, matches_together INTEGER NOT NULL DEFAULT 0, last_match TEXT, team_tag TEXT, status TEXT NOT NULL DEFAULT 'candidate', PRIMARY KEY(tournament_id,team_id,player_id))")
 ]);
 for(const t of UNITED_TEAMS)await db.prepare("INSERT OR IGNORE INTO united_stocks(id,kind,name,tag,stage,price,updated) VALUES(?,?,?,?,?,10000,?)").bind('team:'+t.tag,'team',t.name,t.tag,t.stage,stamp()).run();
 await db.prepare("INSERT OR IGNORE INTO united_accounts(nickname,balance,created) VALUES('__UNITED_OWNER__',1000000,?)").bind(stamp()).run();
}
async function unitedAccountState(db){
 await unitedSchema(db);const a=await db.prepare("SELECT * FROM united_accounts WHERE nickname='__UNITED_OWNER__'").first();
 const h=await db.prepare("SELECT h.stock_id,h.quantity,h.cost_basis,s.name,s.kind,s.tag,s.team_tag,s.price FROM united_holdings h JOIN united_stocks s ON s.id=h.stock_id WHERE h.account_id=? AND h.quantity>0 ORDER BY h.cost_basis DESC").bind(a.id).all();
 const trades=await db.prepare("SELECT t.*,s.name,s.kind,s.tag FROM united_trades t LEFT JOIN united_stocks s ON s.id=t.stock_id WHERE t.account_id=? ORDER BY t.id DESC LIMIT 200").bind(a.id).all();
 const value=h.results.reduce((n,x)=>n+Number(x.quantity)*Number(x.price),0),cost=h.results.reduce((n,x)=>n+Number(x.cost_basis),0);
 return {account:a,holdings:h.results,trades:trades.results,summary:{cash:a.balance,stock_value:value,total_value:a.balance+value,cost_basis:cost,pnl:value-cost}};
}
async function unitedTrade(db,body){
 await unitedSchema(db);const a=await db.prepare("SELECT * FROM united_accounts WHERE nickname='__UNITED_OWNER__'").first();
 const id=String(body.stock_id||''),side=String(body.side||''),qty=Number(body.quantity),s=await db.prepare('SELECT * FROM united_stocks WHERE id=?').bind(id).first();
 if(!s)throw Error('UNITED 상장 종목이 아닙니다');if(!['buy','sell'].includes(side)||!Number.isSafeInteger(qty)||qty<1||qty>100000)throw Error('수량 또는 거래 유형 오류');
 const quoted=Number(body.quoted_price);if(quoted!==s.price)throw Error('주가가 변경되었습니다. 최신 가격을 확인해 주세요');
 const total=qty*s.price,h=await db.prepare('SELECT * FROM united_holdings WHERE account_id=? AND stock_id=?').bind(a.id,id).first(),now=stamp();
 if(side==='buy'){if(a.balance<total)throw Error('보유 포인트가 부족합니다');await db.batch([db.prepare('UPDATE united_accounts SET balance=balance-? WHERE id=?').bind(total,a.id),db.prepare('INSERT INTO united_holdings(account_id,stock_id,quantity,cost_basis) VALUES(?,?,?,?) ON CONFLICT(account_id,stock_id) DO UPDATE SET quantity=quantity+excluded.quantity,cost_basis=cost_basis+excluded.cost_basis').bind(a.id,id,qty,total),db.prepare('INSERT INTO united_trades(account_id,stock_id,side,quantity,price,total,created) VALUES(?,?,?,?,?,?,?)').bind(a.id,id,side,qty,s.price,total,now)])}
 else{if(Number(h?.quantity||0)<qty)throw Error('보유 주식이 부족합니다');const removed=Math.round(Number(h.cost_basis)*qty/Number(h.quantity));await db.batch([db.prepare('UPDATE united_holdings SET quantity=quantity-?,cost_basis=MAX(0,cost_basis-?) WHERE account_id=? AND stock_id=?').bind(qty,removed,a.id,id),db.prepare('UPDATE united_accounts SET balance=balance+? WHERE id=?').bind(total,a.id),db.prepare('INSERT INTO united_trades(account_id,stock_id,side,quantity,price,total,created) VALUES(?,?,?,?,?,?,?)').bind(a.id,id,side,qty,s.price,total,now)])}
 return {ok:true,side,quantity:qty,price:s.price,total};
}
async function unitedApplyTournament(env,tid,limit=20){
 const db=env.DB;await unitedSchema(db);
 const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(tid),true);
 const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean).slice(-Math.max(1,Math.min(50,limit)));
 let applied=0,playersListed=0,ticks=0;const rosterSignatures=new Map();
 for(const mid of ids){
  let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),false)}catch(_){md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),true)}
  const s=unitedMatchSummary(md),pm=new Map(s.participants.map(p=>[p.id,p]));
  for(const r of s.rosters){
   const ps=(r.participantIds||[]).map(id=>pm.get(id)).filter(Boolean);
   if(!ps.length)continue;
   const sig=ps.map(p=>p.playerId).filter(Boolean).sort().join('|');if(sig)rosterSignatures.set(sig,(rosterSignatures.get(sig)||0)+1);
   const teamKey=String(r.teamId??r.id);
   for(const p of ps){if(p.playerId)await db.prepare("INSERT INTO united_rosters(tournament_id,team_id,player_id,player_name,matches_together,last_match) VALUES(?,?,?,?,1,?) ON CONFLICT(tournament_id,team_id,player_id) DO UPDATE SET player_name=excluded.player_name,matches_together=matches_together+1,last_match=excluded.last_match").bind(tid,teamKey,p.playerId,p.name,mid).run();

    if(!p.playerId)continue;const sid='player:'+p.playerId,existing=await db.prepare('SELECT price FROM united_stocks WHERE id=?').bind(sid).first();
    if(!existing){await db.prepare("INSERT INTO united_stocks(id,kind,name,price,player_id,updated) VALUES(?,'player',?,10000,?,?)").bind(sid,p.name,p.playerId,stamp()).run();playersListed++}
    const stock=await db.prepare('SELECT price FROM united_stocks WHERE id=?').bind(sid).first(),seen=await db.prepare('SELECT 1 x FROM united_price_ticks WHERE stock_id=? AND match_id=?').bind(sid,mid).first();
    if(!seen){const pct=unitedPlayerMove(p),price=unitedPrice(stock.price,pct);await db.batch([db.prepare('UPDATE united_stocks SET price=?,name=?,updated=? WHERE id=?').bind(price,p.name,stamp(),sid),db.prepare('INSERT INTO united_price_ticks(stock_id,match_id,created,previous_price,price,change_pct,kills,damage,rank) VALUES(?,?,?,?,?,?,?,?,?)').bind(sid,mid,s.createdAt||stamp(),stock.price,price,pct,p.kills,Math.round(p.damage),p.winPlace)]);ticks++}
   }
  }
  applied++;
 }
 return {ok:true,tournament_id:tid,matches_scanned:applied,players_listed:playersListed,price_ticks_added:ticks,roster_signatures:[...rosterSignatures.entries()].sort((a,b)=>b[1]-a[1]).slice(0,40).map(([players,count])=>({players:players.split('|'),matches_together:count})),note:'선수 종목과 경기별 가격 틱을 확정 저장했습니다. 팀 소속은 roster 반복 조합을 근거로 별도 확정합니다.'};
}
async function unitedCollectorSchema(db){
 await unitedSchema(db);
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS united_tournament_candidates (tournament_id TEXT PRIMARY KEY, created_at TEXT, score INTEGER NOT NULL DEFAULT 0, match_count INTEGER, last_checked TEXT, status TEXT NOT NULL DEFAULT 'candidate', last_error TEXT)"),
  db.prepare("CREATE TABLE IF NOT EXISTS united_match_queue (match_id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, queued_at TEXT NOT NULL, processed_at TEXT)")
 ]);
}
async function unitedDiscoverToDb(env){
 const db=env.DB;await unitedCollectorSchema(db);
 const list=await unitedPubg(env,'tournaments',true),all=unitedTournamentSummary(list);
 for(const x of all){
  const id=String(x.id||'').toLowerCase();let score=0;if(/pgc/.test(id))score+=100;if(/26|2026/.test(id))score+=60;if(/global|champ/.test(id))score+=30;
  await db.prepare("INSERT INTO united_tournament_candidates(tournament_id,created_at,score,last_checked) VALUES(?,?,?,?) ON CONFLICT(tournament_id) DO UPDATE SET created_at=excluded.created_at,score=excluded.score,last_checked=excluded.last_checked").bind(x.id,x.createdAt,score,stamp()).run();
 }
 await db.prepare("INSERT INTO meta(k,v) VALUES('united_discovery_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();
 return {discovered:all.length};
}
async function unitedAutoSelectTournament(env){
 const db=env.DB;await unitedCollectorSchema(db);
 const current=await db.prepare("SELECT v FROM meta WHERE k='united_tournament_id'").first();
 if(current?.v)return {tournament_id:current.v,auto_selected:false};
 const rows=await db.prepare("SELECT tournament_id,score FROM united_tournament_candidates ORDER BY score DESC,created_at DESC LIMIT 12").all();
 for(const row of rows.results||[]){
  try{
   const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(row.tournament_id),true);
   const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
   if(!ids.length)continue;
   const mid=ids[ids.length-1];
   let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),false)}catch(_){continue}
   const s=unitedMatchSummary(md);
   const date=Date.parse(s.createdAt||0),recent=Number.isFinite(date)&&date>=Date.parse('2026-12-01T00:00:00Z');
   if(recent&&s.rosters.length===16&&s.participants.length>=60){
    await db.prepare("INSERT INTO meta(k,v) VALUES('united_tournament_id',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(row.tournament_id).run();
    await db.prepare("UPDATE united_tournament_candidates SET status='selected',match_count=?,last_checked=? WHERE tournament_id=?").bind(ids.length,stamp(),row.tournament_id).run();
    return {tournament_id:row.tournament_id,auto_selected:true,teams:s.rosters.length,players:s.participants.length};
   }
  }catch(e){await db.prepare("UPDATE united_tournament_candidates SET last_error=?,last_checked=? WHERE tournament_id=?").bind(String(e.message||e).slice(0,220),stamp(),row.tournament_id).run()}
 }
 return {tournament_id:null,auto_selected:false};
}
async function unitedHourlySync(env){
 const discovered=await unitedDiscoverToDb(env);
 const selected=await unitedAutoSelectTournament(env);
 if(!selected.tournament_id)return {ok:false,discovered:discovered.discovered,selected:null,message:'PGC 2026 16팀 경기 Tournament 자동 식별 대기'};
 const collected=[];
 for(let i=0;i<6;i++){
  const r=await unitedCollectStep(env);collected.push(r);
  if(!r.processed)break;
 }
 await env.DB.prepare("INSERT INTO meta(k,v) VALUES('united_hourly_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();
 return {ok:true,discovered:discovered.discovered,selected:selected.tournament_id,auto_selected:selected.auto_selected,processed:collected.filter(x=>x.processed).length,steps:collected};
}
async function unitedCollectStep(env){
 const db=env.DB;await unitedCollectorSchema(db);
 const selected=await db.prepare("SELECT v FROM meta WHERE k='united_tournament_id'").first();
 if(!selected?.v)return {skipped:'Tournament 미선택'};
 const tid=selected.v;
 const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(tid),true);
 const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
 for(const mid of ids)await db.prepare("INSERT OR IGNORE INTO united_match_queue(match_id,tournament_id,queued_at) VALUES(?,?,?)").bind(mid,tid,stamp()).run();
 const q=await db.prepare("SELECT match_id FROM united_match_queue WHERE tournament_id=? AND (status='pending' OR (status='error' AND attempts<5)) ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END,queued_at,match_id LIMIT 1").bind(tid).first();
 if(!q){await db.prepare("INSERT INTO meta(k,v) VALUES('united_sync_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();return {tournament_id:tid,queued:ids.length,processed:0}}
 try{
  let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(q.match_id),false)}catch(_){md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(q.match_id),true)}
  const s=unitedMatchSummary(md),pm=new Map(s.participants.map(p=>[p.id,p]));
  for(const r of s.rosters){
   const ps=(r.participantIds||[]).map(id=>pm.get(id)).filter(Boolean),teamKey=String(r.teamId??r.id);
   for(const p of ps){
    if(!p.playerId)continue;const sid='player:'+p.playerId;
    await db.prepare("INSERT INTO united_stocks(id,kind,name,price,player_id,updated) VALUES(?,'player',?,10000,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated=excluded.updated").bind(sid,p.name,p.playerId,stamp()).run();
    await db.prepare("INSERT INTO united_rosters(tournament_id,team_id,player_id,player_name,matches_together,last_match) VALUES(?,?,?,?,1,?) ON CONFLICT(tournament_id,team_id,player_id) DO UPDATE SET player_name=excluded.player_name,matches_together=matches_together+1,last_match=excluded.last_match").bind(tid,teamKey,p.playerId,p.name,q.match_id).run();
    const seen=await db.prepare('SELECT 1 x FROM united_price_ticks WHERE stock_id=? AND match_id=?').bind(sid,q.match_id).first();
    if(!seen){const stock=await db.prepare('SELECT price FROM united_stocks WHERE id=?').bind(sid).first(),pct=unitedPlayerMove(p),price=unitedPrice(stock.price,pct);await db.batch([db.prepare('UPDATE united_stocks SET price=?,updated=? WHERE id=?').bind(price,stamp(),sid),db.prepare('INSERT INTO united_price_ticks(stock_id,match_id,created,previous_price,price,change_pct,kills,damage,rank) VALUES(?,?,?,?,?,?,?,?,?)').bind(sid,q.match_id,s.createdAt||stamp(),stock.price,price,pct,p.kills,Math.round(p.damage),p.winPlace)])}
   }
   const mapped=await db.prepare("SELECT team_tag FROM united_rosters WHERE tournament_id=? AND team_id=? AND status='confirmed' AND team_tag IS NOT NULL LIMIT 1").bind(tid,teamKey).first();
   if(mapped?.team_tag){const sid='team:'+mapped.team_tag,seen=await db.prepare('SELECT 1 x FROM united_price_ticks WHERE stock_id=? AND match_id=?').bind(sid,q.match_id).first();if(!seen){const stock=await db.prepare('SELECT price FROM united_stocks WHERE id=?').bind(sid).first(),m=unitedTeamMove(r,pm),price=unitedPrice(stock.price,m.pct);await db.batch([db.prepare('UPDATE united_stocks SET price=?,updated=? WHERE id=?').bind(price,stamp(),sid),db.prepare('INSERT INTO united_price_ticks(stock_id,match_id,created,previous_price,price,change_pct,kills,damage,rank) VALUES(?,?,?,?,?,?,?,?,?)').bind(sid,q.match_id,s.createdAt||stamp(),stock.price,price,m.pct,m.kills,m.damage,m.rank)])}}
  }
  await db.prepare("UPDATE united_match_queue SET status='done',attempts=attempts+1,processed_at=?,last_error=NULL WHERE match_id=?").bind(stamp(),q.match_id).run();
  await db.prepare("INSERT INTO meta(k,v) VALUES('united_sync_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();
  return {tournament_id:tid,queued:ids.length,processed:1,match_id:q.match_id};
 }catch(e){await db.prepare("UPDATE united_match_queue SET status='error',attempts=attempts+1,last_error=? WHERE match_id=?").bind(String(e.message||e).slice(0,300),q.match_id).run();throw e}
}
async function unitedCollectorStatus(db){
 await unitedCollectorSchema(db);
 const [selected,last,disc,syncErr,q,cands,recentErrors]=await Promise.all([db.prepare("SELECT v FROM meta WHERE k='united_tournament_id'").first(),db.prepare("SELECT v FROM meta WHERE k='united_sync_finished'").first(),db.prepare("SELECT v FROM meta WHERE k='united_discovery_finished'").first(),db.prepare("SELECT v FROM meta WHERE k='united_sync_error'").first(),db.prepare("SELECT status,COUNT(*) n FROM united_match_queue GROUP BY status").all(),db.prepare("SELECT tournament_id,created_at,score,match_count,status,last_checked,last_error FROM united_tournament_candidates ORDER BY score DESC,created_at DESC LIMIT 80").all(),db.prepare("SELECT match_id,attempts,last_error FROM united_match_queue WHERE status='error' ORDER BY attempts DESC LIMIT 5").all()]);
 return {tournament_id:selected?.v||null,last_sync:last?.v||null,last_discovery:disc?.v||null,last_error:syncErr?.v||null,queue:Object.fromEntries(q.results.map(x=>[x.status,x.n])),recent_errors:recentErrors.results,candidates:cands.results};
}
const UNITED_OFFICIAL_NEWS=[
 {id:'pgc-teams-2026',kind:'official',title:'PGC 2026 참가 32팀 확정',summary:'PGC 2026에 출전할 32개 팀이 확정됐다. PGS 포인트, 지역 PGC 포인트, 개최국 와일드카드를 통해 참가팀이 구성됐다.',published_at:'2026-11-05T00:00:00Z',source:'PUBG ESPORTS',url:'https://pubgesports.com/en/news/11375',tags:['PGC 2026','32팀']},
 {id:'pgc-details-2026',kind:'official',title:'PGC 2026 대회 방식·상금 공개',summary:'12월 1일부터 13일까지 32팀이 경쟁한다. 기본 상금은 150만 달러이며 그랜드 파이널 우승 상금은 50만 달러다.',published_at:'2026-11-12T00:00:00Z',source:'PUBG ESPORTS',url:'https://pubgesports.com/en/news/11316',tags:['PGC 2026','상금','대회방식']},
 {id:'pgc-tickets-2026',kind:'official',title:'PGC 2026 그랜드 파이널 이스탄불 개최',summary:'그랜드 파이널은 12월 11~13일 이스탄불에서 열리며 16개 팀이 우승을 두고 경쟁한다.',published_at:'2026-11-16T00:00:00Z',source:'PUBG ESPORTS',url:'https://pubgesports.com/en/news/11319',tags:['PGC 2026','그랜드파이널','이스탄불']},
 {id:'united-event-2026',kind:'official',title:'PUBG UNITED 2026 이벤트 페이지 오픈',summary:'PGC 2026과 2026 PMGC를 한곳에서 다루는 UNITED 이벤트 페이지와 우승 예측 이벤트가 공개됐다.',published_at:'2026-11-17T00:00:00Z',source:'PUBG ESPORTS',url:'https://pubgesports.com/en/news/11403',tags:['UNITED 2026','PGC 2026','이벤트']},
 {id:'pgc-ai-2026',kind:'official',title:'PGC 2026 AI 우승 예측 콘텐츠 공개',summary:'PGC 2026 개막을 앞두고 AI 기반 우승 예측 콘텐츠가 공개됐다. 시장 기대감 참고용 콘텐츠이며 실제 경기 결과를 보장하지 않는다.',published_at:'2026-11-17T00:00:00Z',source:'PUBG ESPORTS',url:'https://pubgesports.com/en/news/11317',tags:['PGC 2026','우승예측']}
];
function unitedNewsDerived(){
 const now=Date.now(),items=[];
 const days=Math.ceil((Date.parse('2026-12-01T11:00:00Z')-now)/86400000);
 if(days>=0)items.push({id:'market-countdown',kind:'market',title:`PGC 2026 개막 D-${days}…32개 팀 종목 관심 구간 진입`,summary:'개막이 가까워지면서 팀·선수 종목의 변동성이 커질 수 있는 시점이다. 이 글은 대회 일정에 기반한 UNITED 증권 자체 시장 브리핑이다.',published_at:new Date().toISOString(),source:'UNITED 증권',tags:['PGC 2026','시장브리핑']});
 items.push({id:'community-vp',kind:'rumor',title:'[시장루머] 우승 후보 선반영 논쟁…개막 전 기대감 어디까지?',summary:'공식 우승 예측 콘텐츠를 계기로 강팀 종목의 기대감이 이미 가격에 반영됐다는 가상의 시장 의견 시나리오다. 실제 사실·투자정보가 아니다.',published_at:new Date(now-1800000).toISOString(),source:'UNITED 커뮤니티 · 가상',tags:['시장루머','가상']});
 return items;
}
function unitedTournamentSummary(d){
  const rows=Array.isArray(d?.data)?d.data:[];
  return rows.map(x=>({id:x.id,type:x.type,createdAt:x.attributes?.createdAt||null}));
}
function unitedMatchSummary(m){
  const a=m?.data?.attributes||{},included=m?.included||[];
  const participants=included.filter(x=>x.type==='participant').map(x=>{const s=x.attributes?.stats||{};return {id:x.id,name:s.name||'',playerId:s.playerId||'',kills:Number(s.kills||0),damage:Number(s.damageDealt||0),assists:Number(s.assists||0),dbnos:Number(s.DBNOs||0),winPlace:Number(s.winPlace||0),timeSurvived:Number(s.timeSurvived||0)}});
  const rosters=included.filter(x=>x.type==='roster').map(x=>{const s=x.attributes?.stats||{};return {id:x.id,rank:Number(s.rank||0),teamId:s.teamId??null,won:s.won||'false',participantIds:(x.relationships?.participants?.data||[]).map(p=>p.id)}});
  const assets=included.filter(x=>x.type==='asset').map(x=>({id:x.id,name:x.attributes?.name||'',url:x.attributes?.URL||null,createdAt:x.attributes?.createdAt||null}));
  return {id:m?.data?.id||null,createdAt:a.createdAt||null,duration:a.duration||null,mapName:a.mapName||null,gameMode:a.gameMode||null,matchType:a.matchType||null,participants,rosters,assets,telemetry:assets.find(x=>String(x.name).toLowerCase()==='telemetry')?.url||assets.find(x=>x.url)?.url||null};
}
async function steamTop100(env){
 const db=env.DB,key='steam_top100_as_fpp',cached=await db.prepare('SELECT v FROM meta WHERE k=?').bind(key).first();
 let prior=null;try{prior=cached?JSON.parse(cached.v):null}catch(_){}
 if(prior&&Date.now()-Date.parse(prior.updated)<14400000)return prior;
 try{
  const seasons=await pubg(env,'steam','seasons');
  const season=seasons.data?.find(x=>x.attributes?.isCurrentSeason)?.id;
  if(!season)throw Error('현재 시즌을 확인할 수 없습니다');
  const data=await pubg(env,'pc-as','leaderboards/'+encodeURIComponent(season)+'/squad-fpp');
  const included=(data.included||[]).filter(x=>x.type==='player');
  const entries=included.map((x,i)=>{const a=x.attributes||{},v=a.stats||{};return {id:x.id,name:a.name||'',rank:Number(a.rank)||i+1,rp:Number(v.rankPoints)||0,kda:v.kda==null?null:Number(v.kda),tier:v.tier||null,subTier:v.subTier||null}}).sort((a,b)=>a.rank-b.rank).slice(0,500);
  if(!entries.length)throw Error('PUBG 리더보드 결과가 비어 있습니다');
  const result={region:'pc-as',mode:'squad-fpp',season,updated:stamp(),entries};
  if(prior&&prior.season===season&&Array.isArray(prior.entries)){
   const old=new Map(prior.entries.map(x=>[x.id,x.rank]));
   const changes=entries.map(x=>({...x,previous_rank:old.get(x.id)||null,delta:old.has(x.id)?old.get(x.id)-x.rank:null})).filter(x=>x.previous_rank!==null&&x.delta!==0||x.previous_rank===null);
   await db.prepare("INSERT INTO meta(k,v) VALUES('steam_rank_changes_as_fpp',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify({season,updated:stamp(),changes})).run();
  }
  await db.prepare("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(key,JSON.stringify(result)).run();
  return result;
 }catch(e){if(prior)return {...prior,stale:true,error:String(e.message||e)};throw e}
}
async function ranked(env,p){
 const seasons=await pubg(env,p.platform,'seasons');const season=seasons.data?.find(s=>s.attributes?.isCurrentSeason)?.id;
 if(!season)return {season:null,rp:null};
 const d=await pubg(env,p.platform,`players/${encodeURIComponent(p.id)}/seasons/${encodeURIComponent(season)}/ranked`);
 const modes=d.data?.attributes?.rankedGameModeStats||{};
 const mode=modes['squad-fpp']||modes.squad||{};
 return {season,rp:mode.currentRankPoint??null,tier:mode.currentTier?.tier||null,subTier:mode.currentTier?.subTier||null,rankMode:modes['squad-fpp']?'squad-fpp':'squad'};
}
async function register(env,name,platform){
 if(!['steam','kakao'].includes(platform))throw Error('steam 또는 kakao 플랫폼만 지원합니다');
 if(!name||name.length>64)throw Error('닉네임을 입력해 주세요');
 const d=await pubg(env,platform,`players?filter[playerNames]=${encodeURIComponent(name)}`);
 const p=d.data?.[0];if(!p)throw Error('PUBG API가 선수 데이터를 반환하지 않았습니다 (200, 빈 목록). 플랫폼: '+platform+', 닉네임: '+name);
 if(await env.DB.prepare('SELECT id FROM players WHERE id=?').bind(p.id).first())throw Error('이미 등록된 선수입니다');
 // Register the verified account first. Ranked stats are optional and can be
 // temporarily unavailable or rate-limited; they must not block registration.
 const now=stamp();
 await env.DB.prepare('INSERT INTO players(id,name,platform,rp,season,updated,created) VALUES(?,?,?,?,?,?,?)').bind(p.id,p.attributes?.name||name,platform,null,null,now,now).run();
 const ids=p.relationships?.matches?.data||[];
 if(ids.length){
  for(let i=0;i<ids.length;i+=40){
   await env.DB.batch(ids.slice(i,i+40).map(m=>env.DB.prepare('INSERT OR IGNORE INTO processed(player,match_id) VALUES(?,?)').bind(p.id,m.id)));
  }
 }
 let rankedStatus='pending';
 try{
  const r=await ranked(env,{id:p.id,platform});
  await env.DB.prepare('UPDATE players SET rp=?,season=? WHERE id=?').bind(r.rp,r.season,p.id).run();
  if(r.rp!=null)await env.DB.prepare('INSERT INTO snapshots(player,created,season,rp) VALUES(?,?,?,?)').bind(p.id,now,r.season,r.rp).run();
  rankedStatus=r.rp==null?'unavailable':'ok';
 }catch(e){rankedStatus='pending';}
 return {id:p.id,rankedStatus};
}
const EFFECT_DEFAULTS={momentum:{enabled:false,weight:100,cap:1.2},chicken:{enabled:false,weight:100,cap:1.2},surprise:{enabled:false,weight:100,cap:1},rp:{enabled:false,weight:100,cap:.8},mood:{enabled:false,weight:100,cap:.5},record:{enabled:false,weight:100,cap:.8},rival:{enabled:false,weight:100,cap:.6},dormant:{enabled:false,weight:100,cap:.6},event:{enabled:false,weight:100,cap:1}};
async function effectSchema(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS price_effect_settings (k TEXT PRIMARY KEY,v TEXT NOT NULL,updated TEXT NOT NULL)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS price_effect_events (player TEXT NOT NULL,match_id TEXT NOT NULL,created TEXT NOT NULL,base_pct REAL NOT NULL,bonus_pct REAL NOT NULL,final_pct REAL NOT NULL,previous_price INTEGER NOT NULL,new_price INTEGER NOT NULL,details TEXT NOT NULL,PRIMARY KEY(player,match_id))").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS price_effect_audit (id INTEGER PRIMARY KEY AUTOINCREMENT,created TEXT NOT NULL,previous TEXT NOT NULL,next TEXT NOT NULL)").run();
}
function validateEffects(raw){
 const effects={};
 for(const [k,d] of Object.entries(EFFECT_DEFAULTS)){
 const v=raw?.effects?.[k]||d;
 if(typeof v.enabled!=='boolean'||!Number.isFinite(Number(v.weight))||Number(v.weight)<0||Number(v.weight)>200||!Number.isFinite(Number(v.cap))||Number(v.cap)<0||Number(v.cap)>3)throw Error('효과 설정 범위 오류: '+k);
 effects[k]={enabled:v.enabled,weight:Number(v.weight),cap:Number(v.cap)};
 }
 const globalCap=Number(raw?.globalCap??3);
 if(!Number.isFinite(globalCap)||globalCap<0||globalCap>5)throw Error('전체 상한은 0~5%p');
 return {effects,globalCap};
}
async function getEffectConfig(db){
 await effectSchema(db);const row=await db.prepare("SELECT v FROM price_effect_settings WHERE k='active'").first();
 return row?validateEffects(JSON.parse(row.v)):validateEffects({effects:EFFECT_DEFAULTS,globalCap:3});
}
function effectCalculation(input,config){
 const {base,history,kills,damage,rank,marketScore,rpDelta,rpTierChange,rivalScore,dormantDays,eventPct}=input,detail={};
 const add=(id,raw)=>{const c=config.effects[id];if(c.enabled&&raw){detail[id]=Number(clamp(raw*c.weight/100,-c.cap,c.cap).toFixed(4))}};
 const games=history.filter(t=>t.kills!=null);
 let streak=0;
 for(const g of games){const sign=Math.sign(Number(g.change_pct));if(!sign)break;if(streak&&Math.sign(streak)!==sign)break;streak+=sign}
 const a=Math.abs(streak);add('momentum',Math.sign(streak)*(a>=5?1.2:a>=3?.7:a>=2?.3:0));
 let chickenStreak=rank===1?1:0;
 if(rank===1)for(const g of games){if(Number(g.rank)===1)chickenStreak++;else break}
 add('chicken',chickenStreak>=3?1.2:chickenStreak===2?.8:chickenStreak===1?.4:0);
 const prior=games.slice(0,10);
 if(prior.length>=5&&kills!=null&&damage!=null){
 const avg=prior.reduce((a,t)=>a+Number(t.kills||0)*.8+Number(t.damage||0)/200,0)/prior.length;
 const current=Number(kills)*.8+Number(damage)/200;
 const ratio=avg>=1?current/avg:null;
 add('surprise',ratio===null?0:ratio>=2?1:ratio>=1.5?.5:ratio<=.5?-.5:0);
 }
 if(rpTierChange==='up')add('rp',.8);else if(rpTierChange==='down')add('rp',-.8);
 if(Number.isFinite(marketScore))add('mood',marketScore>=76?.5:marketScore>=56?.2:marketScore<=24?-.5:marketScore<=44?-.2:0);
 if(games.length>=10&&kills!=null&&damage!=null){
 const highKills=Math.max(...games.map(g=>Number(g.kills||0))),highDamage=Math.max(...games.map(g=>Number(g.damage||0)));
 const k=Number(kills)>highKills,d=Number(damage)>highDamage;
 add('record',k&&d?0.8:(k||d?0.5:0));
 }
 if(Number.isFinite(rivalScore))add('rival',rivalScore);
 if(Number.isFinite(dormantDays)&&dormantDays>=14)add('dormant',dormantDays>=30?-.6:-.3);
 if(Number.isFinite(eventPct))add('event',eventPct);
 const rawBonus=Object.values(detail).reduce((a,b)=>a+b,0),bonus=clamp(rawBonus,-config.globalCap,config.globalCap);
 return {details:detail,raw_bonus_pct:Number(rawBonus.toFixed(4)),bonus_pct:Number(bonus.toFixed(4)),final_pct:Number(clamp(base+bonus,-10,10).toFixed(4))};
}
async function calculateMatchEffects(db,p,input,config){
 const history=await db.prepare('SELECT kills,damage,rank,change_pct FROM ticks WHERE player=? AND kills IS NOT NULL ORDER BY id DESC LIMIT 30').bind(p.id).all();
 // Compare only pre-existing completed match records; do not retroactively reprice peers.
 let rivalScore=null,dormantDays=null,eventPct=null;
 if(config.effects.rival.enabled){
  const peers=await db.prepare('SELECT player,AVG(kills*0.8+damage/200.0) AS avg_score FROM (SELECT player,kills,damage,ROW_NUMBER() OVER(PARTITION BY player ORDER BY id DESC) AS rn FROM (SELECT player,kills,damage,id FROM ticks ORDER BY id DESC LIMIT 500) WHERE kills IS NOT NULL AND player<>?) WHERE rn<=5 GROUP BY player HAVING COUNT(*)>=3 ORDER BY ABS(avg_score-?) ASC LIMIT 1').bind(p.id,Number(input.kills||0)*.8+Number(input.damage||0)/200).all();
  const peer=peers.results[0];
  if(peer){const score=Number(input.kills||0)*.8+Number(input.damage||0)/200;rivalScore=score>Number(peer.avg_score)*1.2?.4:score<Number(peer.avg_score)*.8?-.4:0}
 }
 if(config.effects.dormant.enabled){
  const last=await db.prepare('SELECT created FROM ticks WHERE player=? AND kills IS NOT NULL ORDER BY id DESC LIMIT 1').bind(p.id).first();
  if(last?.created)dormantDays=Math.max(0,(Date.parse(stamp())-Date.parse(last.created))/86400000);
 }
 if(config.effects.event.enabled){
  const row=await db.prepare("SELECT v FROM settings WHERE k='active_market_event'").first();
  if(row){try{const e=JSON.parse(row.v);if(Date.parse(e.expires)>Date.now())eventPct=Number(e.pct)}catch(_){}}
 }
 return effectCalculation({...input,history:history.results,marketScore:null,rivalScore,dormantDays,eventPct},config);
}

async function pollPlayer(env,p,prefetched=null){
 const d=prefetched||await pubg(env,p.platform,`players/${encodeURIComponent(p.id)}`);
 const ids=(d.data?.relationships?.matches?.data||[]).map(x=>x.id).reverse();
 const unseen=[];
 for(let i=0;i<ids.length;i+=80){const chunk=ids.slice(i,i+80);const seen=await env.DB.prepare('SELECT match_id FROM processed WHERE player=? AND match_id IN ('+chunk.map(()=>'?').join(',')+')').bind(p.id,...chunk).all();const set=new Set(seen.results.map(x=>x.match_id));for(const id of chunk)if(!set.has(id))unseen.push(id);}
 // A bounded batch is essential for free-tier CPU, external API limits and request duration.
 const batch=unseen.slice(0,2);let applied=0;const effectConfig=await getEffectConfig(env.DB);
 for(const id of batch){
  if(await collectionOff(env))break;
  const m=await pubg(env,p.platform,`matches/${encodeURIComponent(id)}`);
  const attrs=m.data?.attributes||{};
  const stats=m.included?.filter(x=>x.type==='participant').map(x=>x.attributes?.stats).find(x=>x?.playerId===p.id);
  const matchType=String(attrs.matchType||'').toLowerCase();
  // PUBG API: competitive=ranked, official=normal. Ignore custom/arcade/AI matches.
  const isRanked=matchType==='competitive',isNormal=matchType==='official';
  if(stats&&(isRanked||isNormal)){
   const kills=Number(stats.kills||0),damage=Number(stats.damageDealt||0),rank=Number(stats.winPlace||16);
   const perf=clamp(kills*.8+damage/200+(rank===1?3:rank<=5?1:rank>=13?-3:rank>=9?-1:0)-3,-10,10);
   const row=await env.DB.prepare('SELECT price FROM players WHERE id=?').bind(p.id).first();
   const w=await env.DB.prepare("SELECT v FROM settings WHERE k='rp_weight'").first();
   // Ranked retains the existing RP/performance split. Normal matches have no RP:
   // apply a reduced 50%-strength performance change to limit farming volatility.
   const pct=clamp(isRanked?perf*(1-Number(w?.v??50)/100):perf*0.5,-10,10);
   const effect=await calculateMatchEffects(env.DB,p,{base:pct,kills,damage,rank},effectConfig);
   const price=Math.max(100,Math.round(row.price*(1+effect.final_pct/100)));
   const participants=(m.included||[]).filter(x=>x.type==='participant');
   const own=participants.find(x=>x.attributes?.stats?.playerId===p.id);
   const roster=(m.included||[]).find(x=>x.type==='roster'&&x.relationships?.participants?.data?.some(y=>y.id===own?.id));
   const memberIds=roster?.relationships?.participants?.data?.map(y=>y.id)||[];
   const teamDamage=memberIds.length>1?participants.filter(x=>memberIds.includes(x.id)).reduce((sum,x)=>sum+Number(x.attributes?.stats?.damageDealt||0),0):null;
   const numeric=k=>stats[k]!=null&&Number.isFinite(Number(stats[k]))?Number(stats[k]):null;
   const extra={assists:numeric('assists'),dbnos:numeric('DBNOs'),revives:numeric('revives'),survival_seconds:numeric('timeSurvived'),deaths:stats.deathType==='alive'?0:stats.deathType?1:null,team_damage:teamDamage};
   
   await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO ticks(player,match_id,created,price,change_pct,kills,damage,rank,reason) VALUES(?,?,?,?,?,?,?,?,?)').bind(p.id,id,attrs.createdAt||stamp(),price,effect.final_pct,kills,damage,rank,isRanked?'경쟁전 경기':'일반전 경기'),
    env.DB.prepare('UPDATE players SET price=?,updated=? WHERE id=?').bind(price,stamp(),p.id),
    env.DB.prepare('INSERT OR IGNORE INTO price_effect_events(player,match_id,created,base_pct,bonus_pct,final_pct,previous_price,new_price,details) VALUES(?,?,?,?,?,?,?,?,?)').bind(p.id,id,stamp(),pct,effect.bonus_pct,effect.final_pct,row.price,price,JSON.stringify(effect.details)),
    env.DB.prepare('INSERT OR IGNORE INTO processed(player,match_id) VALUES(?,?)').bind(p.id,id),
    env.DB.prepare('INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').bind('match_stats:'+p.id+':'+id,JSON.stringify(extra))
   ]);applied++;
  }else await env.DB.prepare('INSERT OR IGNORE INTO processed(player,match_id) VALUES(?,?)').bind(p.id,id).run();
 }
 // Only compare RP when all currently discoverable matches have been processed.
 if(unseen.length<=batch.length){
  const rpMetaKey='rp_checked:'+p.id;
  const rpMeta=await env.DB.prepare('SELECT v FROM meta WHERE k=?').bind(rpMetaKey).first();
  if(!rpMeta||Date.now()-Date.parse(rpMeta.v)>1800000){
  const r=await ranked(env,p);
  const delta=r.season===p.season&&r.rp!=null&&p.rp!=null?r.rp-p.rp:null;
  // RP is informational only: ranked match placement is already priced in perf.
  // Do not apply a second RP price change for the same competitive results.
  await env.DB.prepare('UPDATE players SET rp=?,season=?,updated=? WHERE id=?').bind(r.rp,r.season,stamp(),p.id).run();
  if(r.rp!=null)await env.DB.prepare('INSERT INTO snapshots(player,created,season,rp) VALUES(?,?,?,?)').bind(p.id,stamp(),r.season,r.rp).run();
  await env.DB.prepare("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind('rank_detail:'+p.id,JSON.stringify({tier:r.tier,subTier:r.subTier,rankMode:r.rankMode,season:r.season,checked:stamp()})).run();
  await env.DB.prepare("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(rpMetaKey,stamp()).run();
  }
 }
 return {applied,remaining:Math.max(0,unseen.length-batch.length)};
}
async function collectionOff(env){const r=await env.DB.prepare("SELECT v FROM settings WHERE k='collection_off'").first();return r?.v==='1';}
async function sync(env){
 if(await collectionOff(env))return {skipped:'수집 OFF'};
 // Every five minutes, enqueue all listed players; a one-minute worker drains
 // the queue within the shared PUBG API request budget.
 const db=env.DB,now=Date.now(),cycle=Math.floor(now/300000);
 await db.prepare("CREATE TABLE IF NOT EXISTS sync_queue (player TEXT PRIMARY KEY, cycle INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, last_checked TEXT, last_error TEXT, applied INTEGER NOT NULL DEFAULT 0)").run();
 const prior=await db.prepare("SELECT v FROM meta WHERE k='sync_cycle'").first();
 if(Number(prior?.v)!==cycle){
  const players=await db.prepare('SELECT id FROM players').all();
  if(players.results.length){
   await db.batch(players.results.map(p=>db.prepare("INSERT INTO sync_queue(player,cycle,status,attempts,last_error) VALUES(?,?,'pending',0,NULL) ON CONFLICT(player) DO UPDATE SET cycle=excluded.cycle,status=CASE WHEN sync_queue.status='pending' THEN 'pending' ELSE 'pending' END,attempts=0,last_error=NULL").bind(p.id,cycle)));
  }
  await db.prepare("INSERT INTO meta(k,v) VALUES('sync_cycle',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(cycle)).run();
 }
 const pending=await db.prepare("SELECT q.player,p.* FROM sync_queue q JOIN players p ON p.id=q.player WHERE q.status='pending' ORDER BY q.last_checked IS NOT NULL,q.last_checked ASC,q.player LIMIT 10").all();
 let checked=0,applied=0,failures=0;
 const groups=new Map();
 for(const p of pending.results){const shard=String(p.platform||'steam');if(!groups.has(shard))groups.set(shard,[]);groups.get(shard).push(p)}
 for(const [shard,players] of groups){
  let data;
  try{data=await pubg(env,shard,'players?filter[playerIds]='+encodeURIComponent(players.map(p=>p.id).join(',')))}
  catch(e){if(String(e.message||e).includes('429')||String(e.message||e).startsWith('API_RATE_LIMIT'))break;failures++;continue}
  const byId=new Map((data.data||[]).map(x=>[x.id,x]));
  for(const p of players){
  try{
   const playerData=byId.get(p.id);
   if(!playerData)throw Error('PUBG 선수 조회 결과에 계정 없음');
   const r=await pollPlayer(env,p,{data:playerData});
   checked++;applied+=r.applied;
   await db.prepare("UPDATE sync_queue SET status='done',attempts=attempts+1,last_checked=?,last_error=NULL,applied=? WHERE player=?").bind(stamp(),r.applied,p.id).run();
  }catch(e){
   const msg=String(e.message||e);
   if(msg.startsWith('API_RATE_LIMIT')||msg.includes('(429)'))break;
   failures++;
   await db.prepare("UPDATE sync_queue SET status='error',attempts=attempts+1,last_checked=?,last_error=? WHERE player=?").bind(stamp(),msg.slice(0,300),p.id).run();
  }
 }
 }
 const counts=await db.prepare("SELECT status,COUNT(*) AS n FROM sync_queue GROUP BY status").all();
 const stats=Object.fromEntries(counts.results.map(x=>[x.status,x.n]));
 await db.prepare("INSERT INTO meta(k,v) VALUES('sync_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();
 if(failures)await db.prepare("INSERT INTO meta(k,v) VALUES('sync_error',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(failures+'명 조회 오류 (선수별 갱신 현황 확인)').run();
 else await db.prepare("DELETE FROM meta WHERE k='sync_error'").run();
 return {checked,applied,pending:stats.pending||0,failed:stats.error||0,completed:stats.done||0};
}



const kstDate=iso=>new Date(new Date(iso).getTime()+9*3600000).toISOString().slice(0,10);
function candleKey(iso,period){
 const d=kstDate(iso);if(period==='1d')return d;
 const x=new Date(d+'T00:00:00Z');
 if(period==='1w'){x.setUTCDate(x.getUTCDate()-(x.getUTCDay()+6)%7);return x.toISOString().slice(0,10);}
 return d.slice(0,7);
}
async function candleData(db,id,period){
 const [ticks,trades,p]=await Promise.all([
 db.prepare('SELECT id,created,price,change_pct FROM ticks WHERE player=? ORDER BY id ASC LIMIT 4000').bind(id).all(),
 db.prepare('SELECT created,quantity FROM investor_trades WHERE player_id=? ORDER BY id ASC LIMIT 4000').bind(id).all(),
 db.prepare('SELECT id,name,price,created FROM players WHERE id=?').bind(id).first()
 ]);
 if(!p)return null;
 const buckets=new Map();let prev=10000;
 const ensure=(key,price)=>{if(!buckets.has(key))buckets.set(key,{time:key,open:price,high:price,low:price,close:price,volume:0,events:0});return buckets.get(key)};
 for(const t of ticks.results){
 const price=Number(t.price),key=candleKey(t.created,period),c=ensure(key,prev);
 c.high=Math.max(c.high,price);c.low=Math.min(c.low,price);c.close=price;c.events++;prev=price;
 }
 for(const t of trades.results){const key=candleKey(t.created,period),c=ensure(key,prev);c.volume+=Number(t.quantity)||0;}
 return {player:{id:p.id,name:p.name,price:p.price},period,candles:[...buckets.values()].sort((a,b)=>a.time.localeCompare(b.time)).slice(-360),limited:ticks.results.length>=4000||trades.results.length>=4000};
}
async function marketAnalytics(db){
 const [players,ticks,vol]=await Promise.all([
 db.prepare('SELECT id,name,price,rp,platform,created FROM players ORDER BY id').all(),
 db.prepare('SELECT player,price,change_pct,kills,damage,rank,created,id FROM ticks ORDER BY id DESC LIMIT 1200').all(),
 db.prepare("SELECT player_id,SUM(quantity) AS volume,SUM(total) AS turnover FROM investor_trades WHERE created>=? GROUP BY player_id").bind(new Date(Date.now()-86400000).toISOString()).all()
 ]);
 const byPlayer=new Map(),vmap=new Map(vol.results.map(v=>[v.player_id,v]));
 for(const t of ticks.results){if(!byPlayer.has(t.player))byPlayer.set(t.player,[]);byPlayer.get(t.player).push(t)}
 const now=Date.now(),dayStart=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Seoul'}));dayStart.setHours(0,0,0,0);
 const items=players.results.map(p=>{
 const arr=byPlayer.get(p.id)||[],recent=arr.filter(t=>Date.parse(t.created)>=now-30*86400000),games=recent.filter(t=>t.kills!=null),last=arr[0],v=vmap.get(p.id);
 const prior=last&&Number.isFinite(Number(last.change_pct))&&Math.abs(Number(last.change_pct))<99?Number(last.price)/(1+Number(last.change_pct)/100):Number(p.price);
 const first=arr[arr.length-1],base=first?Number(first.price):10000;
 const returns=arr.slice(0,30).map(t=>Number(t.change_pct)).filter(Number.isFinite),mean=returns.length?returns.reduce((a,b)=>a+b,0)/returns.length:0;
 const volatility=returns.length>1?Math.sqrt(returns.reduce((a,b)=>a+(b-mean)**2,0)/(returns.length-1)):0;
 return {id:p.id,name:p.name,price:Number(p.price),rp:p.rp,platform:p.platform,change_pct:prior?((Number(p.price)-prior)/prior)*100:0,volume:Number(v?.volume||0),turnover:Number(v?.turnover||0),baseline:base>0?base:10000,average_kills:games.length?games.reduce((a,t)=>a+Number(t.kills||0),0)/games.length:null,average_damage:games.length?games.reduce((a,t)=>a+Number(t.damage||0),0)/games.length:null,games:games.length,volatility,history_points:arr.length};
 });
 const index=items.length?items.reduce((sum,p)=>sum+p.price/p.baseline,0)/items.length*1000:1000;
 const historyDates=new Set();
 for(const t of ticks.results){const d=kstDate(t.created);historyDates.add(d)}
 const days=[...historyDates].sort().slice(-90);
 const ascending=new Map([...byPlayer].map(([id,arr])=>[id,arr.slice().reverse()]));
 const cursors=new Map(items.map(p=>[p.id,{index:0,price:p.baseline}]));
 const history=[];
 for(const day of days){
  const end=Date.parse(day+'T14:59:59.999Z');
  for(const p of items){const cur=cursors.get(p.id),arr=ascending.get(p.id)||[];while(cur.index<arr.length&&Date.parse(arr[cur.index].created)<=end){cur.price=Number(arr[cur.index].price);cur.index++}}
  const value=items.length?items.reduce((sum,p)=>sum+cursors.get(p.id).price/p.baseline,0)/items.length*1000:1000;
  history.push({date:day,value:Number(value.toFixed(2))});
 }
 if(!history.length||history.at(-1).value!==Number(index.toFixed(2)))history.push({date:kstDate(stamp()),value:Number(index.toFixed(2))});
 return {index:{value:Number(index.toFixed(2)),method:'equal_weight_first_observed',constituents:items.length,history,history_note:'현재 상장 종목 기준으로 과거 가격을 재구성한 참고 지수이며 상장·상장폐지 시 과거 수치가 변경될 수 있습니다.'},rankings:{gainers:items.slice().sort((a,b)=>b.change_pct-a.change_pct).slice(0,10),losers:items.slice().sort((a,b)=>a.change_pct-b.change_pct).slice(0,10),volume:items.slice().sort((a,b)=>b.volume-a.volume).slice(0,10),turnover:items.slice().sort((a,b)=>b.turnover-a.turnover).slice(0,10)},players:items,generated_at:stamp(),history_limited:ticks.results.length>=12000};
}

async function marketSchema(db){
 await db.batch([
 db.prepare("CREATE TABLE IF NOT EXISTS portfolio_snapshots(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL,created TEXT NOT NULL,cash INTEGER NOT NULL,holdings_value INTEGER NOT NULL,total_value INTEGER NOT NULL,reason TEXT NOT NULL)"),
 db.prepare("CREATE INDEX IF NOT EXISTS idx_portfolio_account ON portfolio_snapshots(account_id,id)"),
 db.prepare("CREATE TABLE IF NOT EXISTS market_notices(id INTEGER PRIMARY KEY AUTOINCREMENT,created TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,category TEXT NOT NULL DEFAULT '공지')")
 ]);
}
async function snapshotAccount(db,accountId,reason){
 await marketSchema(db);
 const a=await db.prepare("SELECT balance FROM investor_accounts WHERE id=?").bind(accountId).first();if(!a)return;
 const h=await db.prepare("SELECT COALESCE(SUM(h.quantity*p.price),0) AS value FROM investor_holdings h JOIN players p ON p.id=h.player_id WHERE h.account_id=? AND h.quantity>0").bind(accountId).first();
 const cash=Number(a.balance),value=Number(h?.value||0);
 await db.prepare("INSERT INTO portfolio_snapshots(account_id,created,cash,holdings_value,total_value,reason) VALUES(?,?,?,?,?,?)").bind(accountId,stamp(),cash,value,cash+value,reason).run();
}
async function marketStats(db){
 await tradeSchema(db);await marketSchema(db);
 const [volume,notices,top]=await Promise.all([
  db.prepare("SELECT player_id,COUNT(*) AS trades,COALESCE(SUM(quantity),0) AS volume,COALESCE(SUM(total),0) AS turnover FROM investor_trades GROUP BY player_id ORDER BY turnover DESC LIMIT 300").all(),
  db.prepare("SELECT id,created,title,body,category FROM market_notices ORDER BY id DESC LIMIT 30").all(),
  db.prepare("SELECT p.id,p.name,COALESCE(v.trades,0) AS trades,COALESCE(v.volume,0) AS volume,COALESCE(v.turnover,0) AS turnover FROM players p LEFT JOIN (SELECT player_id,COUNT(*) AS trades,SUM(quantity) AS volume,SUM(total) AS turnover FROM investor_trades GROUP BY player_id) v ON v.player_id=p.id ORDER BY turnover DESC LIMIT 20").all()
 ]);
 return {volume:volume.results,notices:notices.results,top:top.results};
}
function tickNews(t,p){
 const pct=Number(t.change_pct||0),reason=String(t.reason||'주가 반영');
 const detail=t.kills!=null?`${t.kills}킬 · ${Math.round(t.damage||0)}딜 · ${t.rank||'—'}위`:t.rp_delta!=null?`RP ${t.rp_delta>0?'+':''}${t.rp_delta}`:'';
 return {created:t.created,category:'경기 속보',player:t.player,title:`${p?.name||'선수'} ${reason}, 주가 ${pct>=0?'상승':'하락'} ${Math.abs(pct).toFixed(2)}%`,body:`${detail} · 반영 주가 ${Number(t.price).toLocaleString('ko-KR')} P`};
}

async function tradeSchema(db){
 await db.batch([
  db.prepare("CREATE TABLE IF NOT EXISTS investor_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, nickname TEXT NOT NULL UNIQUE COLLATE NOCASE, balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), created TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS investor_holdings (account_id INTEGER NOT NULL, player_id TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0), cost_basis INTEGER NOT NULL DEFAULT 0 CHECK(cost_basis>=0), PRIMARY KEY(account_id,player_id))"),
  db.prepare("CREATE TABLE IF NOT EXISTS investor_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, amount INTEGER NOT NULL, balance_after INTEGER NOT NULL, reason TEXT NOT NULL, created TEXT NOT NULL)"),
  db.prepare("CREATE TABLE IF NOT EXISTS investor_trades (id INTEGER PRIMARY KEY AUTOINCREMENT, account_id INTEGER NOT NULL, player_id TEXT NOT NULL, side TEXT NOT NULL CHECK(side IN ('buy','sell')), quantity INTEGER NOT NULL CHECK(quantity>0), price INTEGER NOT NULL CHECK(price>0), total INTEGER NOT NULL, created TEXT NOT NULL)")
 ]);
}
async function investors(db){
 await tradeSchema(db);
 const [a,h,t]=await Promise.all([
  db.prepare("SELECT id,nickname,balance,created FROM investor_accounts ORDER BY id DESC LIMIT 300").all(),
  db.prepare("SELECT h.account_id,h.player_id,h.quantity,h.cost_basis,p.name AS player_name,p.price FROM investor_holdings h JOIN players p ON p.id=h.player_id WHERE h.quantity>0").all(),
  db.prepare("SELECT t.id,a.nickname,p.name AS player_name,t.side,t.quantity,t.price,t.total,t.created FROM investor_trades t JOIN investor_accounts a ON a.id=t.account_id LEFT JOIN players p ON p.id=t.player_id ORDER BY t.id DESC LIMIT 80").all()
 ]);
 return {accounts:a.results,holdings:h.results,trades:t.results};
}
async function investorAction(env,path,body){
 const db=env.DB;await tradeSchema(db);
 if(path==='/api/investors/create'){
  const name=String(body.nickname||'').trim();
  if(name.length<2||name.length>40)throw Error('시청자 닉네임은 2~40자로 입력해 주세요');
  await db.prepare('INSERT INTO investor_accounts(nickname,created) VALUES(?,?)').bind(name,stamp()).run();
  return {ok:true};
 }
 const accountId=Number(body.account_id);
 if(!Number.isSafeInteger(accountId)||accountId<=0)throw Error('시청자 계좌를 선택해 주세요');
 const account=await db.prepare('SELECT * FROM investor_accounts WHERE id=?').bind(accountId).first();
 if(!account)throw Error('시청자 계좌가 없습니다');
 if(path==='/api/investors/grant'){
  const amount=Number(body.amount);
  if(!Number.isSafeInteger(amount)||amount<=0||amount>1000000000)throw Error('지급액은 1~10억 P');
  await db.batch([
   db.prepare('UPDATE investor_accounts SET balance=balance+? WHERE id=?').bind(amount,accountId),
   db.prepare('INSERT INTO investor_ledger(account_id,amount,balance_after,reason,created) VALUES(?,?,(SELECT balance FROM investor_accounts WHERE id=?),?,?)').bind(accountId,amount,accountId,'스트리머 지급',stamp())
  ]);
  await snapshotAccount(db,accountId,'포인트 지급');
  return {ok:true};
 }
 if(path==='/api/investors/trade'){
  const halt=await db.prepare("SELECT v FROM settings WHERE k='market_halt'").first();
  if(halt?.v==='1')throw Error('현재 시장 거래가 일시 중지되었습니다');
  const playerId=String(body.player_id||'');
  const player=await db.prepare('SELECT id,name,price FROM players WHERE id=?').bind(playerId).first();
  if(!player)throw Error('상장된 선수가 아닙니다');
  const side=String(body.side||''),quantity=Number(body.quantity);
  if(!['buy','sell'].includes(side)||!Number.isSafeInteger(quantity)||quantity<1||quantity>100000)throw Error('거래 유형 또는 수량이 올바르지 않습니다');
  const quoted=Number(body.quoted_price);
  if(!Number.isSafeInteger(quoted)||quoted!==player.price)throw Error('주가가 변경되었습니다. 최신 가격으로 다시 확인해 주세요');
  const total=quantity*player.price;
  if(!Number.isSafeInteger(total)||total>1000000000000)throw Error('거래 금액이 너무 큽니다');
  const holding=await db.prepare('SELECT quantity,cost_basis FROM investor_holdings WHERE account_id=? AND player_id=?').bind(accountId,playerId).first();
  if(side==='buy'&&account.balance<total)throw Error('시청자 보유 포인트가 부족합니다');
  if(side==='sell'&&Number(holding?.quantity||0)<quantity)throw Error('시청자 보유 주식이 부족합니다');
  const now=stamp();
  if(side==='buy'){
   await db.batch([
    db.prepare('UPDATE investor_accounts SET balance=balance-? WHERE id=?').bind(total,accountId),
    db.prepare('INSERT INTO investor_holdings(account_id,player_id,quantity,cost_basis) VALUES(?,?,?,?) ON CONFLICT(account_id,player_id) DO UPDATE SET quantity=quantity+excluded.quantity,cost_basis=cost_basis+excluded.cost_basis').bind(accountId,playerId,quantity,total),
    db.prepare('INSERT INTO investor_trades(account_id,player_id,side,quantity,price,total,created) VALUES(?,?,?,?,?,?,?)').bind(accountId,playerId,side,quantity,player.price,total,now)
   ]);
  }else{
   const costRemoved=Math.round(Number(holding.cost_basis)*quantity/Number(holding.quantity));
   await db.batch([
    db.prepare('UPDATE investor_holdings SET quantity=quantity-?,cost_basis=MAX(0,cost_basis-?) WHERE account_id=? AND player_id=? AND quantity>=?').bind(quantity,costRemoved,accountId,playerId,quantity),
    db.prepare('UPDATE investor_accounts SET balance=balance+? WHERE id=?').bind(total,accountId),
    db.prepare('INSERT INTO investor_trades(account_id,player_id,side,quantity,price,total,created) VALUES(?,?,?,?,?,?,?)').bind(accountId,playerId,side,quantity,player.price,total,now)
   ]);
  }
  await snapshotAccount(db,accountId,side==='buy'?'주식 매수':'주식 매도');
  return {ok:true,price:player.price,total};
 }
 throw Error('알 수 없는 거래 요청');
}

const OWNER_NICK='__JJOSA_OWNER_ONLY__';
async function ownerAccount(db){
 await tradeSchema(db);
 await db.prepare('INSERT OR IGNORE INTO investor_accounts(nickname,balance,created) VALUES(?,?,?)').bind(OWNER_NICK,1000000,stamp()).run();
 return db.prepare('SELECT id,nickname,balance FROM investor_accounts WHERE nickname=?').bind(OWNER_NICK).first();
}
async function ownerAction(env,path,body){
 const db=env.DB,owner=await ownerAccount(db);
 if(path==='/api/owner/state'){
  const data=await investors(db);
  const trades=await db.prepare('SELECT t.id,t.player_id,p.name AS player_name,t.side,t.quantity,t.price,t.total,t.created FROM investor_trades t LEFT JOIN players p ON p.id=t.player_id WHERE t.account_id=? ORDER BY t.id DESC LIMIT 300').bind(owner.id).all();
  const ledger=await db.prepare('SELECT amount,balance_after,reason,created FROM investor_ledger WHERE account_id=? ORDER BY id DESC LIMIT 100').bind(owner.id).all();
  await marketSchema(db);
  const initial=await db.prepare('SELECT 1 AS exists_row FROM portfolio_snapshots WHERE account_id=? LIMIT 1').bind(owner.id).first();
  if(!initial)await snapshotAccount(db,owner.id,'최초 자산 기준점');
  const history=await db.prepare('SELECT created,cash,holdings_value,total_value,reason FROM portfolio_snapshots WHERE account_id=? ORDER BY id DESC LIMIT 240').bind(owner.id).all();
  return {ok:true,account:owner,holdings:data.holdings.filter(x=>x.account_id===owner.id),trades:trades.results,ledger:ledger.results,history:history.results.reverse()};
 }
 if(path==='/api/owner/fund'){
  const amount=Number(body.amount);
  if(!Number.isSafeInteger(amount)||amount<1||amount>1000000000)throw Error('충전 금액은 1~10억 P');
  return investorAction(env,'/api/investors/grant',{account_id:owner.id,amount});
 }
 if(path==='/api/owner/trade'){
  return investorAction(env,'/api/investors/trade',{...body,account_id:owner.id});
 }
 throw Error('지원하지 않는 요청');
}



const NOTICE_CATEGORIES={tournament:1,win:1.5,return:.8,scheduled:.3,neutral:0,break:0,other:0};
async function noticeSchema(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS soop_notice_config (k TEXT PRIMARY KEY,v TEXT NOT NULL)").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS soop_notice_posts (id INTEGER PRIMARY KEY AUTOINCREMENT,bj_id TEXT NOT NULL,post_no TEXT NOT NULL,player_id TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL,created TEXT NOT NULL,detected TEXT NOT NULL,category TEXT NOT NULL,proposed_pct REAL NOT NULL,status TEXT NOT NULL DEFAULT 'pending',reviewed TEXT,applied_pct REAL NOT NULL DEFAULT 0,UNIQUE(bj_id,post_no))").run();
 await db.prepare("CREATE TABLE IF NOT EXISTS soop_notice_log (id INTEGER PRIMARY KEY AUTOINCREMENT,created TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL)").run();
}
async function noticeConfig(db){
 await noticeSchema(db);
 const row=await db.prepare("SELECT v FROM soop_notice_config WHERE k='active'").first();
 return row?JSON.parse(row.v):{auto_check:true,interval_minutes:10,approval_mode:'optional',daily_cap:2,price_effect_enabled:false};
}
function classifyNotice(title){
 const t=String(title).slice(0,180);
 if(/개인사정|건강|사고|병원|논란|사과|휴방|잠시 쉬|방송 쉼/i.test(t))return {category:'break',pct:0};
 if(/우승|챔피언|1등 확정/i.test(t)&&/배그|PUBG|대회|경쟁전/i.test(t))return {category:'win',pct:1.5};
 if(/배그|PUBG|경쟁전/i.test(t)&&/대회|참가|출전/i.test(t))return {category:'tournament',pct:1};
 if(/배그|PUBG/i.test(t)&&/복귀|컴백/i.test(t))return {category:'return',pct:.8};
 if(/배그|PUBG|경쟁전/i.test(t)&&/방송|진행|예정/i.test(t))return {category:'scheduled',pct:.3};
 return {category:'neutral',pct:0};
}
async function ingestNotice(db,bjId,postNo,title,url){
 await noticeSchema(db);
 const c=await db.prepare("SELECT player_id FROM soop_candidates WHERE bj_id=? AND status='approved'").bind(bjId).first();
 if(!c?.player_id||!await db.prepare('SELECT id FROM players WHERE id=?').bind(c.player_id).first())throw Error('연결된 상장 선수 없음');
 if(!/^https:\/\/www\.sooplive\.com\/station\/[a-zA-Z0-9_-]+\/post\/[0-9]+$/.test(url))throw Error('올바른 SOOP 공지 URL 필요');
 if(url.split('/')[4]!==bjId||url.split('/')[6]!==String(postNo))throw Error('공지 작성 채널과 주소 불일치');
 const v=classifyNotice(title);
 await db.prepare("INSERT OR IGNORE INTO soop_notice_posts(bj_id,post_no,player_id,title,url,created,detected,category,proposed_pct,status) VALUES(?,?,?,?,?,?,?,?,?,'pending')").bind(bjId,String(postNo),c.player_id,String(title).slice(0,180),url,stamp(),stamp(),v.category,v.pct).run();
 return v;
}
async function scanNoticeBoards(env){
 if(await collectionOff(env))return {skipped:'수집 OFF'};
 const db=env.DB,cfg=await noticeConfig(db);
 if(!cfg.auto_check)return {skipped:'자동 확인 OFF'};
 // The undocumented channel endpoint is NOT called without explicit operator confirmation
 // that the intended use is authorized by SOOP. No authentication bypass or retry evasion.
 if(env.SOOP_BOARD_FETCH_APPROVED!=='true')return {skipped:'SOOP 게시판 수집 허용 여부 미확인: 수집 대기'};
 const slot=Math.floor(Date.now()/(cfg.interval_minutes*60000));
 const prev=await db.prepare("SELECT v FROM soop_notice_config WHERE k='last_scan_slot'").first();
 if(Number(prev?.v)===slot)return {skipped:'10분 확인 주기 대기'};
 await db.prepare("INSERT INTO soop_notice_config(k,v) VALUES('last_scan_slot',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(slot)).run();
 await soopSchema(db);
 const channels=await db.prepare("SELECT bj_id FROM soop_candidates WHERE status='approved' AND player_id IS NOT NULL ORDER BY bj_id LIMIT 10").all();
 let found=0,errors=[];
 for(const c of channels.results){
  try{
   const endpoint='https://api-channel.sooplive.com/v1.1/channel/'+encodeURIComponent(c.bj_id)+'/board?perPage=10&type=all&orderBy=reg_date&page=1';
   const response=await fetch(endpoint,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(7000)});
   if(!response.ok)throw Error('HTTP '+response.status);
   const data=await response.json();
   if(!Array.isArray(data.contents))throw Error('게시판 응답 형식 변경');
   const posts=[...data.contents,...(Array.isArray(data.noticeData)?data.noticeData:[])].filter(x=>String(x.userId)===c.bj_id&&/^\d+$/.test(String(x.titleNo||''))).sort((a,b)=>Number(b.titleNo)-Number(a.titleNo));
   const baseline=await db.prepare("SELECT v FROM soop_notice_config WHERE k=?").bind('baseline:'+c.bj_id).first();
   const newest=posts.length?String(posts[0].titleNo):null;
   if(!baseline){if(newest)await db.prepare("INSERT OR IGNORE INTO soop_notice_config(k,v) VALUES(?,?)").bind('baseline:'+c.bj_id,newest).run();continue}
   for(const p of posts.filter(x=>BigInt(String(x.titleNo))>BigInt(baseline.v)).slice(0,3)){
    const url='https://www.sooplive.com/station/'+c.bj_id+'/post/'+p.titleNo;
    await ingestNotice(db,c.bj_id,p.titleNo,String(p.title||'공지'),url);found++;
   }
   if(newest&&BigInt(newest)>BigInt(baseline.v))await db.prepare("UPDATE soop_notice_config SET v=? WHERE k=?").bind(newest,'baseline:'+c.bj_id).run();
  }catch(e){errors.push(c.bj_id+': '+String(e.message).slice(0,90))}
 }
 await db.prepare("INSERT INTO soop_notice_log(created,action,detail) VALUES(?,?,?)").bind(stamp(),'scan',JSON.stringify({found,errors})).run();
 return {found,errors,channels:channels.results.length};
}
async function applyNotice(db,id){
 const cfg=await noticeConfig(db),post=await db.prepare('SELECT * FROM soop_notice_posts WHERE id=?').bind(id).first();
 if(!post||post.status!=='pending')throw Error('대기 중인 공지가 아닙니다');
 const player=await db.prepare('SELECT price FROM players WHERE id=?').bind(post.player_id).first();
 if(!player)throw Error('상장된 선수가 없습니다');
 const kstDay=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 const previous=await db.prepare("SELECT COALESCE(SUM(applied_pct),0) AS total FROM soop_notice_posts WHERE player_id=? AND status='applied' AND substr(datetime(reviewed,'+9 hours'),1,10)=?").bind(post.player_id,kstDay).first();
 const remaining=Math.max(0,cfg.daily_cap-Number(previous.total||0)),pct=Math.min(Math.max(0,post.proposed_pct),remaining);
 if(!cfg.price_effect_enabled)throw Error('공지 주가 반영 스위치가 OFF입니다');
 const price=Math.max(100,Math.round(player.price*(1+pct/100)));
 const result=await db.prepare("UPDATE soop_notice_posts SET status='applied',reviewed=?,applied_pct=? WHERE id=? AND status='pending'").bind(stamp(),pct,id).run();
 if(!result.meta?.changes)throw Error('이미 처리된 공지입니다');
 await db.batch([
  db.prepare('UPDATE players SET price=?,updated=? WHERE id=?').bind(price,stamp(),post.player_id),
  db.prepare('INSERT OR IGNORE INTO ticks(player,match_id,created,price,change_pct,reason) VALUES(?,?,?,?,?,?)').bind(post.player_id,'soop-notice:'+post.bj_id+':'+post.post_no,stamp(),price,pct,'SOOP 공지 이벤트: '+post.category)
 ]);
 return {price,pct};
}


async function stockImageSchema(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS stock_images(player_id TEXT PRIMARY KEY,image_data TEXT NOT NULL,updated TEXT NOT NULL)").run();
}
function validateStockImage(value){
 if(typeof value!=='string'||value.length>145000||!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('PNG/JPG/WebP 이미지 100KB 이하만 등록할 수 있습니다');
 return value;
}
async function stockImageMap(db){
 await stockImageSchema(db);
 const r=await db.prepare('SELECT player_id,image_data FROM stock_images').all();
 return Object.fromEntries(r.results.map(x=>[x.player_id,x.image_data]));
}

async function soopSchema(db){
 await db.prepare("CREATE TABLE IF NOT EXISTS soop_candidates (bj_id TEXT PRIMARY KEY,bj_nick TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',category TEXT NOT NULL DEFAULT '',viewers INTEGER NOT NULL DEFAULT 0,channel_url TEXT NOT NULL DEFAULT '',first_seen TEXT NOT NULL,last_seen TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',pubg_name TEXT,platform TEXT,player_id TEXT)").run();
}
async function scanSoop(env,force=false){
 const db=env.DB;await soopSchema(db);
 const cycle=Math.floor(Date.now()/1800000),previous=await db.prepare("SELECT v FROM meta WHERE k='soop_scan_cycle'").first();
 if(!force&&Number(previous?.v)===cycle)return {skipped:true,reason:'30분 탐색 주기 대기'};
 if(!env.OANOR_API_KEY)throw Error('SOOP 탐색 연동을 위해 OANOR_API_KEY Worker 비밀키 설정이 필요합니다');
 const res=await fetch('https://api.oanor.com/soop-api/v1/live?limit=60',{headers:{'x-oanor-key':env.OANOR_API_KEY,'Accept':'application/json'},signal:AbortSignal.timeout(12000)});
 if(!res.ok)throw Error('SOOP 방송 정보 제공 API 오류: HTTP '+res.status);
 const data=await res.json(),broadcasts=data?.data?.broadcasts;
 if(!Array.isArray(broadcasts))throw Error('SOOP 방송 응답 형식이 예상과 다릅니다');
 let matched=0,added=0;
 for(const b of broadcasts){
  const category=String(b.category||''),title=String(b.title||''),tags=Array.isArray(b.hashtags)?b.hashtags.join(' '):'';
  if(!/배틀그라운드|PUBG|배그/i.test(category+' '+tags+' '+title))continue;
  const id=String(b.bj_id||'').trim(),nick=String(b.bj_nick||'').trim();
  if(!/^[a-zA-Z0-9_-]{2,80}$/.test(id)||!nick)continue;
  matched++;
  const existing=await db.prepare('SELECT bj_id FROM soop_candidates WHERE bj_id=?').bind(id).first();
  await db.prepare("INSERT INTO soop_candidates(bj_id,bj_nick,title,category,viewers,channel_url,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(bj_id) DO UPDATE SET bj_nick=excluded.bj_nick,title=excluded.title,category=excluded.category,viewers=excluded.viewers,channel_url=excluded.channel_url,last_seen=excluded.last_seen").bind(id,nick,title.slice(0,400),category.slice(0,120),Math.max(0,Number(b.viewers)||0),String(b.channel_url||'https://play.sooplive.co.kr/'+id).slice(0,300),stamp(),stamp()).run();
  if(!existing)added++;
 }
 await db.prepare("INSERT INTO meta(k,v) VALUES('soop_scan_cycle',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(cycle)).run();
 await db.prepare("INSERT INTO meta(k,v) VALUES('soop_scan_finished',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(stamp()).run();
 await db.prepare("DELETE FROM meta WHERE k='soop_scan_error'").run();
 return {checked:broadcasts.length,matched,added,coverage:'상위 최대 60개 라이브 방송 중 PUBG 관련 방송'};
}
async function soopCandidates(db){
 await soopSchema(db);
 const rows=await db.prepare("SELECT bj_id,bj_nick,title,category,viewers,channel_url,first_seen,last_seen,status,pubg_name,platform,player_id FROM soop_candidates ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,last_seen DESC LIMIT 250").all();
 const last=await db.prepare("SELECT v FROM meta WHERE k='soop_scan_finished'").first(),error=await db.prepare("SELECT v FROM meta WHERE k='soop_scan_error'").first();
 return {candidates:rows.results,mode:'manual',last_scan:last?.v||null,error:error?.v||null};
}

export default {
 async scheduled(event,env,ctx){ctx.waitUntil(unitedHourlySync(env).catch(async e=>{try{await env.DB.prepare("INSERT INTO meta(k,v) VALUES('united_sync_error',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(e.message||e)).run()}catch(_){}}));ctx.waitUntil(sync(env).catch(()=>{}));ctx.waitUntil(scanNoticeBoards(env).catch(()=>{}));},
 async fetch(request,env){
 const url=new URL(request.url),path=url.pathname;
 try{
  if(path==='/api/united/collector-status'&&request.method==='GET')return J(await unitedCollectorStatus(env.DB));
  if(path==='/api/united/rosters'&&request.method==='GET'){await unitedSchema(env.DB);const tid=String(url.searchParams.get('tournament')||'');const rows=await env.DB.prepare("SELECT tournament_id,team_id,team_tag,status,player_id,player_name,matches_together,last_match FROM united_rosters WHERE (?='' OR tournament_id=?) ORDER BY team_id,matches_together DESC,player_name").bind(tid,tid).all();return J({rosters:rows.results})}
  if(path==='/api/united/team-roster'&&request.method==='GET'){await unitedSchema(env.DB);const tag=String(url.searchParams.get('tag')||'');const rows=await env.DB.prepare("SELECT r.player_id,r.player_name,r.matches_together,r.last_match,s.price FROM united_rosters r LEFT JOIN united_stocks s ON s.player_id=r.player_id WHERE r.team_tag=? AND r.status='confirmed' ORDER BY r.matches_together DESC,r.player_name").bind(tag).all();return J({team_tag:tag,players:rows.results})}
  if(path==='/api/united/stock-history'&&request.method==='GET'){await unitedSchema(env.DB);const id=String(url.searchParams.get('id')||'');const s=await env.DB.prepare('SELECT * FROM united_stocks WHERE id=?').bind(id).first();if(!s)return J({error:'종목 없음'},404);const ticks=await env.DB.prepare('SELECT * FROM united_price_ticks WHERE stock_id=? ORDER BY created,id').bind(id).all();return J({stock:s,ticks:ticks.results})}
  if(path==='/api/united/account'&&request.method==='GET')return J(await unitedAccountState(env.DB));
  if(path==='/api/united/stocks'&&request.method==='GET'){await unitedSchema(env.DB);const rows=await env.DB.prepare("SELECT * FROM united_stocks ORDER BY kind,price DESC,name").all();return J({stocks:rows.results,generated_at:stamp()})}
  if(path==='/api/united/trades'&&request.method==='GET'){await unitedSchema(env.DB);const rows=await env.DB.prepare("SELECT t.*,s.name,s.kind,s.tag FROM united_trades t LEFT JOIN united_stocks s ON s.id=t.stock_id ORDER BY t.id DESC LIMIT 200").all();return J({trades:rows.results})}
  if(path==='/api/united/price-preview'&&request.method==='GET'){
   const tid=String(url.searchParams.get('tournament')||'').trim();
   if(!tid)return J({error:'Tournament ID가 필요합니다'},400);
   const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(tid),true);
   const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
   const selected=ids.slice(-15),playerAgg=new Map(),teamRounds=[];
   for(const mid of selected){
    let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),false)}catch(_){md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),true)}
    const s=unitedMatchSummary(md),pm=new Map(s.participants.map(p=>[p.id,p]));
    for(const p of s.participants){
     if(!p.playerId)continue;const pct=unitedPlayerMove(p),x=playerAgg.get(p.playerId)||{player_id:p.playerId,name:p.name,price:10000,matches:0,total_pct:0,kills:0,damage:0,assists:0};
     x.price=unitedPrice(x.price,pct);x.matches++;x.total_pct+=pct;x.kills+=p.kills;x.damage+=p.damage;x.assists+=p.assists;playerAgg.set(p.playerId,x);
    }
    for(const r of s.rosters){const m=unitedTeamMove(r,pm);teamRounds.push({match_id:mid,roster_id:r.id,...m})}
   }
   return J({tournament_id:tid,match_count:ids.length,processed_matches:selected.length,players:[...playerAgg.values()].map(x=>({...x,total_pct:Number(x.total_pct.toFixed(2)),damage:Math.round(x.damage)})).sort((a,b)=>b.price-a.price),team_rounds:teamRounds,formula:{player:'kill 1% + damage/200% + assist 0.3% + placement bonus - 3%, per-match cap -8~+12%',team:'placement + team kills 0.5% - 3%, per-match cap -10~+15%'},mode:'preview_only_no_DB_write',generated_at:stamp()});
  }
  if(path==='/api/united/market'&&request.method==='GET'){
   return J({market:'PUBG UNITED 2026',initial_price:10000,teams:unitedTeamPayload(),team_count:UNITED_TEAMS.length,player_listing_mode:'Tournament API verified Player ID',tournament_link:'auto-discovery',generated_at:stamp()});
  }
  if(path==='/api/united/live-discovery'&&request.method==='GET'){
   const list=await unitedPubg(env,'tournaments',true);
   const all=unitedTournamentSummary(list),ranked=all.map(x=>{const id=String(x.id||'').toLowerCase();let score=0;if(/pgc/.test(id))score+=100;if(/26|2026/.test(id))score+=60;if(/global|champ/.test(id))score+=30;return {...x,score}}).sort((a,b)=>b.score-a.score||String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
   return J({candidates:ranked.slice(0,60),total:all.length,pgc_like:ranked.filter(x=>x.score>=100).slice(0,20),note:'Tournament createdAt 날짜 필터를 제거했습니다. ID의 PGC/2026 패턴은 정렬에만 사용하며 모든 Tournament를 후보로 조회할 수 있습니다.',generated_at:stamp()});
  }
  if(path==='/api/united/inspect-tournament'&&request.method==='GET'){
   const tid=String(url.searchParams.get('id')||'').trim();
   if(!tid||tid.length>180||!/^[a-zA-Z0-9._:-]+$/.test(tid))return J({error:'올바른 Tournament ID가 필요합니다'},400);
   const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(tid),true);
   const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
   if(!ids.length)return J({id:tid,match_count:0,latest_match:null,max_teams:0,players:[]});
   const mid=ids[ids.length-1];
   let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),false)}catch(e){return J({id:tid,match_count:ids.length,error:'최신 경기 조회 실패: '+String(e.message||e).slice(0,160)},502)}
   const s=unitedMatchSummary(md),players=new Map();
   for(const p of s.participants)if(p.playerId)players.set(p.playerId,{player_id:p.playerId,name:p.name,symbol:'P-'+String(p.name||p.playerId).toUpperCase(),price:10000,verified_by_api:true});
   return J({id:tid,match_count:ids.length,latest_match:s.createdAt,max_teams:s.rosters.length,players:[...players.values()],match_id:mid,external_requests:2,generated_at:stamp()});
  }
  if(path==='/api/united/news-center'&&request.method==='GET'){
   const official=UNITED_OFFICIAL_NEWS.map(x=>({...x,verified:true,virtual:false}));
   const derived=unitedNewsDerived().map(x=>({...x,verified:x.kind==='market',virtual:x.kind==='rumor'}));
   const items=[...derived,...official].sort((a,b)=>String(b.published_at).localeCompare(String(a.published_at)));
   return J({items,counts:{all:items.length,official:items.filter(x=>x.kind==='official').length,market:items.filter(x=>x.kind==='market').length,rumor:items.filter(x=>x.kind==='rumor').length},sources:['PUBG ESPORTS','PUBG.com','UNITED 증권'],generated_at:stamp(),storage:'read-only preview; not inserted into existing feed/D1'});
  }
  if(path==='/api/united/status'&&request.method==='GET'){
   return J({ok:true,api_key_configured:!!env.PUBG_API_KEY,db_isolated:true,mode:'read-only',generated_at:stamp()});
  }
  if(path==='/api/united/find-pgc26'&&request.method==='GET'){
   const officialTeams=['VP','17','EA','DNS','T1','FLC','TWIS','MiTH','TL','GodL','C9','WOLF','4AM','PeRo','EDG','JDG','NAVI','09','ACE','VIT','DN','GK','FN','AE','SE','BRU','SP','FS','AL','RS','APG','S2G'];
   const list=await unitedPubg(env,'tournaments',true);
   const candidates=unitedTournamentSummary(list).filter(x=>String(x.createdAt||'').startsWith('2026-'));
   const results=[];
   for(const t of candidates.slice(0,80)){
    try{
     const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(t.id),true);
     const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
     const sampleIds=[...new Set([ids[0],ids[Math.floor(ids.length/2)],ids[ids.length-1]].filter(Boolean))];
     const names=new Set();let maxTeams=0,minTeams=999,latest=null,earliest=null,telemetry=false;
     for(const mid of sampleIds){
      try{
       let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),false)}catch(_){md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(mid),true)}
       const s=unitedMatchSummary(md);for(const p of s.participants||[])if(p.name)names.add(p.name);
       maxTeams=Math.max(maxTeams,s.rosters?.length||0);minTeams=Math.min(minTeams,s.rosters?.length||0);telemetry=telemetry||!!s.telemetry;
       if(s.createdAt){if(!earliest||s.createdAt<earliest)earliest=s.createdAt;if(!latest||s.createdAt>latest)latest=s.createdAt}
      }catch(_){}
     }
     const id=String(t.id).toLowerCase(),dateScore=(earliest&&Date.parse(earliest)>=Date.parse('2026-11-24'))?35:(t.createdAt&&Date.parse(t.createdAt)>=Date.parse('2026-11-15'))?20:0;
     const scaleScore=maxTeams>=16?20:maxTeams>=14?12:0,matchScore=ids.length>=10?15:ids.length>=5?8:0,playerScore=names.size>=60?15:names.size>=40?8:0;
     const nameScore=/pgc|global|champ/.test(id)?15:0;
     const score=Math.min(100,dateScore+scaleScore+matchScore+playerScore+nameScore);
     results.push({id:t.id,score,createdAt:t.createdAt,match_count:ids.length,sampled_matches:sampleIds.length,earliest_sample:earliest,latest_sample:latest,unique_players:names.size,max_teams:maxTeams,min_teams:minTeams===999?0:minTeams,telemetry,player_names:[...names].sort()});
    }catch(e){results.push({id:t.id,score:0,error:String(e.message||e)})}
   }
   results.sort((a,b)=>b.score-a.score||String(b.createdAt||'').localeCompare(String(a.createdAt||'')));
   return J({target:'PGC 2026 / PUBG UNITED 2026 PC',official_team_count:32,official_team_tags:officialTeams,candidates:results,generated_at:stamp(),method:'2026 tournaments; first/middle/last match samples; date, lobby scale, match count and player count heuristic. Candidate score is discovery aid, not official identity proof.'});
  }
  if(path==='/api/united/analyze-2026'&&request.method==='GET'){
   const list=await unitedPubg(env,'tournaments',true);
   const candidates=unitedTournamentSummary(list).filter(x=>String(x.createdAt||'').startsWith('2026-'));
   const results=[];
   for(const t of candidates.slice(0,80)){
    try{
     const td=await unitedPubg(env,'tournaments/'+encodeURIComponent(t.id),true);
     const ids=(td?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
     let sample=null;
     if(ids.length){
      try{let md;try{md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(ids[0]),false)}catch(_){md=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(ids[0]),true)}sample=unitedMatchSummary(md)}catch(_){}
     }
     results.push({id:t.id,createdAt:t.createdAt,match_count:ids.length,sample_match_id:ids[0]||null,match_created_at:sample?.createdAt||null,map:sample?.mapName||null,players:sample?.participants?.length||0,teams:sample?.rosters?.length||0,telemetry:!!sample?.telemetry,player_names:(sample?.participants||[]).map(p=>p.name).filter(Boolean).slice(0,80)});
    }catch(e){results.push({id:t.id,createdAt:t.createdAt,error:String(e.message||e)})}
   }
   return J({year:2026,count:results.length,candidates:results,generated_at:stamp(),note:'각 Tournament의 첫 경기 표본을 읽어 후보 식별에 사용합니다. DB에는 저장하지 않습니다.'});
  }
  if(path==='/api/united/tournaments'&&request.method==='GET'){
   const d=await unitedPubg(env,'tournaments',true);
   return J({tournaments:unitedTournamentSummary(d),raw_count:Array.isArray(d?.data)?d.data.length:0,generated_at:stamp()});
  }
  if(path==='/api/united/tournament'&&request.method==='GET'){
   const id=String(url.searchParams.get('id')||'').trim();
   if(!id||id.length>180||!/^[a-zA-Z0-9._:-]+$/.test(id))return J({error:'올바른 Tournament ID가 필요합니다'},400);
   const d=await unitedPubg(env,'tournaments/'+encodeURIComponent(id),true);
   const matches=(d?.data?.relationships?.matches?.data||[]).map(x=>x.id).filter(Boolean);
   return J({id:d?.data?.id||id,createdAt:d?.data?.attributes?.createdAt||null,match_ids:matches,match_count:matches.length});
  }
  if(path==='/api/united/match'&&request.method==='GET'){
   const id=String(url.searchParams.get('id')||'').trim();
   if(!id||id.length>180||!/^[a-zA-Z0-9-]+$/.test(id))return J({error:'올바른 Match ID가 필요합니다'},400);
   let d;try{d=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(id),false)}
   catch(e){d=await unitedPubg(env,'shards/tournament/matches/'+encodeURIComponent(id),true)}
   return J(unitedMatchSummary(d));
  }
  if(path==='/api/soop/notices'&&request.method==='GET'){
   const config=await noticeConfig(env.DB);
   const posts=await env.DB.prepare('SELECT n.*,p.name FROM soop_notice_posts n LEFT JOIN players p ON p.id=n.player_id ORDER BY n.id DESC LIMIT 100').all();
   return J({config,posts:posts.results,collector_authorized:env.SOOP_BOARD_FETCH_APPROVED==='true'});
  }
  if(path==='/api/market/effects'&&request.method==='GET'){
   const config=await getEffectConfig(env.DB);return J({config,mode:'live_when_enabled'});
  }
  if(path==='/api/market/effects/history'&&request.method==='GET'){
   await effectSchema(env.DB);const id=url.searchParams.get('id');
   const rows=id?await env.DB.prepare('SELECT * FROM price_effect_events WHERE player=? ORDER BY created DESC LIMIT 100').bind(id).all():await env.DB.prepare('SELECT e.*,p.name FROM price_effect_events e LEFT JOIN players p ON p.id=e.player ORDER BY e.created DESC LIMIT 100').all();
   return J({events:rows.results.map(x=>({...x,details:JSON.parse(x.details)}))});
  }
  if(path==='/api/player/candles'&&request.method==='GET'){
   const id=url.searchParams.get('id')||'',period=url.searchParams.get('period')||'1d';
   if(!id||id.length>150||!['1d','1w','1m'].includes(period))return J({error:'선수 ID 또는 기간 오류'},400);
   await tradeSchema(env.DB);
   const data=await candleData(env.DB,id,period);return data?J(data):J({error:'상장된 선수가 아닙니다'},404);
  }
  if(path==='/api/market/analytics'&&request.method==='GET'){
   await tradeSchema(env.DB);
   return J(await marketAnalytics(env.DB));
  }
  if(path==='/api/market/news'&&request.method==='GET'){
   await marketSchema(env.DB);
   const [t,n]=await Promise.all([env.DB.prepare('SELECT t.*,p.name FROM ticks t JOIN players p ON p.id=t.player ORDER BY t.id DESC LIMIT 80').all(),env.DB.prepare('SELECT id,created,title,body,category FROM market_notices ORDER BY id DESC LIMIT 30').all()]);
   return J({news:[...t.results.map(x=>({...tickNews(x,{name:x.name}),player_id:x.player})),...n.results.map(x=>({...x,player_id:null}))].sort((a,b)=>String(b.created).localeCompare(String(a.created))).slice(0,80)});
  }
  if(path==='/api/market/fun'&&request.method==='GET'){
   const db=env.DB;
   const [recent,players,rankChange]=await Promise.all([
    db.prepare("SELECT t.id,t.player,t.created,t.price,t.change_pct,t.kills,t.damage,t.rank,t.reason,p.name FROM ticks t JOIN players p ON p.id=t.player ORDER BY t.id DESC LIMIT 100").all(),
    db.prepare("SELECT id,name,price FROM players").all(),
    db.prepare("SELECT v FROM meta WHERE k='steam_rank_changes_as_fpp'").first()
   ]);
   const items=recent.results;
   const alerts=items.filter(t=>Math.abs(Number(t.change_pct||0))>=5||Number(t.rank)===1||Number(t.kills)>=10).slice(0,12).map(t=>{
    const pct=Number(t.change_pct||0),kills=Number(t.kills||0);
    const kind=Math.abs(pct)>=8?(pct>0?'폭등':'폭락'):Math.abs(pct)>=5?(pct>0?'급등':'급락'):Number(t.rank)===1?'치킨':'고킬';
    return {id:t.id,player:t.player,name:t.name,kind,pct,kills,rank:t.rank,created:t.created};
   });
   const date=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
   const dayStart=date+'T00:00:00+09:00';
   const dayRows=await db.prepare("SELECT t.player,t.price,t.change_pct,t.created,p.name FROM ticks t JOIN players p ON p.id=t.player WHERE t.created>=? ORDER BY t.player,t.id").bind(dayStart).all();
   const daily=new Map();
   for(const t of dayRows.results){
    const v=Number(t.change_pct||0),end=Number(t.price||0);
    const start=v===-100?end:end/(1+v/100);
    if(!daily.has(t.player))daily.set(t.player,{id:t.player,name:t.name,start,price:end});
    else daily.get(t.player).price=end;
   }
   const kings=[...daily.values()].filter(x=>x.start>0).map(x=>({...x,pct:(x.price/x.start-1)*100})).sort((a,b)=>b.pct-a.pct).slice(0,3);
   const badgeStats=await db.prepare("SELECT player,COUNT(CASE WHEN rank=1 THEN 1 END) AS chickens,MAX(kills) AS max_kills,COUNT(*) AS games FROM ticks WHERE kills IS NOT NULL GROUP BY player").all();
   const badgeMap=new Map(badgeStats.results.map(x=>[x.player,x]));
   const achievements=players.results.map(p=>{const st=badgeMap.get(p.id)||{},badges=[];if(Number(st.chickens)>=10)badges.push('치킨 사냥꾼');if(Number(st.max_kills)>=10)badges.push('킬 머신');if(Number(st.games)>=100)badges.push('베테랑');return {id:p.id,name:p.name,badges}}).filter(x=>x.badges.length);
   let changes=[];try{changes=JSON.parse(rankChange?.v||'{}').changes||[]}catch(_){}
   return J({alerts,kings,rank_changes:changes.slice(0,10),achievements:achievements.slice(0,10),day:date,generated_at:stamp()});
  }
  if(path==='/api/leaderboard/steam'&&request.method==='GET'){
   try{return J(await steamTop100(env))}catch(e){return J({entries:[],error:String(e.message||e),region:'pc-as',mode:'squad-fpp'},503)}
  }
  if(path==='/api/collection/status'&&request.method==='GET')return J({off:await collectionOff(env)});
  if(path==='/api/market/players'&&request.method==='GET'){
   try{
    const p=await env.DB.prepare('SELECT id,name,platform,price,rp FROM players ORDER BY price DESC').all();
    const t=await env.DB.prepare('SELECT id,player,match_id,created,price,change_pct,kills,damage,rank,rp_delta,reason FROM ticks ORDER BY id DESC LIMIT 250').all().catch(()=>({results:[]}));
    return J({players:p.results||[],ticks:t.results||[],stock_images:{},connected:!!env.PUBG_API_KEY,fallback:true});
   }catch(e){return J({error:'선수 목록 조회 실패',detail:String(e.message||e)},503)}
  }
  if(path==='/api/state'&&request.method==='GET'){
   const [p,t,last,error,halt]=await Promise.all([env.DB.prepare('SELECT * FROM players ORDER BY price DESC').all(),env.DB.prepare('SELECT * FROM ticks ORDER BY id DESC LIMIT 250').all(),env.DB.prepare("SELECT v FROM meta WHERE k='sync_finished'").first(),env.DB.prepare("SELECT v FROM meta WHERE k='sync_error'").first(),env.DB.prepare("SELECT v FROM settings WHERE k='market_halt'").first()]);
   const queue=await env.DB.prepare("SELECT name,q.status,q.last_checked,q.last_error,q.applied FROM sync_queue q JOIN players p ON p.id=q.player ORDER BY p.name").all().catch(()=>({results:[]}));
   const completed=queue.results.filter(x=>x.status==='done').length;
   const rankRows=await env.DB.prepare("SELECT k,v FROM meta WHERE k >= 'rank_detail:' AND k < 'rank_detail;'").all().catch(()=>({results:[]}));
   const rankMap=new Map((rankRows.results||[]).flatMap(x=>{try{return [[x.k.slice(12),JSON.parse(x.v)]]}catch{return []}}));
   const rankedPlayers=p.results.filter(x=>x.rp!=null).slice().sort((a,b)=>Number(b.rp)-Number(a.rp));
   const rankPositions=new Map(rankedPlayers.map((x,i)=>[x.id,i+1]));
   p.results=p.results.map(x=>({...x,rank_tier:rankMap.get(x.id)?.tier||null,rank_subtier:rankMap.get(x.id)?.subTier||null,rank_mode:rankMap.get(x.id)?.rankMode||null,rp_rank:rankPositions.get(x.id)||null}));
   const stockImages=await stockImageMap(env.DB).catch(()=>({}));
   return J({players:p.results,stock_images:stockImages,ticks:t.results,market_halted:halt?.v==='1',connected:!!env.PUBG_API_KEY,interval:300,sync:{running:false,last_finished:last?.v||null,error:error?.v||null,completed,queue:queue.results}});
  }
  if(path==='/api/player/history'&&request.method==='GET'){
   const id=url.searchParams.get('id')||'';if(!id||id.length>150)return J({error:'올바른 선수 ID가 필요합니다'},400);
   const p=await env.DB.prepare('SELECT id,name,platform,price,rp FROM players WHERE id=?').bind(id).first();if(!p)return J({error:'상장된 선수가 아닙니다'},404);
   const ticks=await env.DB.prepare('SELECT id,player,match_id,created,price,change_pct,kills,damage,rank,rp_delta,reason FROM ticks WHERE player=? ORDER BY id DESC LIMIT 300').bind(id).all();
   const recent=ticks.results.filter(t=>t.kills!=null).slice(0,25);
   const keys=recent.map(t=>'match_stats:'+id+':'+t.match_id);
   const extras=keys.length?await env.DB.prepare('SELECT k,v FROM meta WHERE k IN ('+keys.map(()=>'?').join(',')+')').bind(...keys).all().catch(()=>({results:[]})):{results:[]};
   const byKey=new Map(extras.results.map(x=>{try{return [x.k,JSON.parse(x.v)]}catch{return [x.k,{}]}}));
   return J({player:p,ticks:ticks.results.map(t=>({...t,...(byKey.get('match_stats:'+id+':'+t.match_id)||{})}))});
  }
  if(path==='/api/market/overview'&&request.method==='GET'){
   const stats=await marketStats(env.DB);
   const ticks=await env.DB.prepare('SELECT t.*,p.name FROM ticks t JOIN players p ON p.id=t.player ORDER BY t.id DESC LIMIT 80').all();
   return J({...stats,news:ticks.results.map(t=>tickNews(t,{name:t.name})),generated_at:stamp()});
  }
  if(path==='/api/health'&&request.method==='GET')return J({ok:true,bindings:{db:!!env.DB,assets:!!env.ASSETS,admin_token:!!env.ADMIN_TOKEN,admin_password:!!env.ADMIN_PASSWORD,pubg_api_key:!!env.PUBG_API_KEY},deployment:'auth-diagnostics-v1'});
  if(path==='/api/united/collect-now'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);
   try{return J(await unitedHourlySync(env))}catch(e){return J({error:String(e.message||e)},500)}
  }
  if(path==='/api/united/discover-cache'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);return J(await unitedDiscoverToDb(env));
  }
  if(path==='/api/united/select-tournament'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);
   const body=await request.json().catch(()=>({})),tid=String(body.tournament_id||'').trim();if(!tid||tid.length>180)return J({error:'Tournament ID 필요'},400);
   await unitedCollectorSchema(env.DB);await env.DB.prepare("INSERT INTO meta(k,v) VALUES('united_tournament_id',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(tid).run();return J({ok:true,tournament_id:tid});
  }
  if(path==='/api/united/confirm-roster'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);
   if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);
   const body=await request.json().catch(()=>({})),tid=String(body.tournament_id||''),teamId=String(body.team_id||''),tag=String(body.team_tag||'');
   if(!UNITED_TEAMS.some(x=>x.tag===tag))return J({error:'32개 UNITED 팀 태그 중 하나를 선택해 주세요'},400);
   const rows=await env.DB.prepare('SELECT player_id FROM united_rosters WHERE tournament_id=? AND team_id=?').bind(tid,teamId).all();if(!rows.results.length)return J({error:'해당 roster 후보가 없습니다'},404);
   await env.DB.batch([env.DB.prepare("UPDATE united_rosters SET status='candidate',team_tag=NULL WHERE tournament_id=? AND team_tag=?").bind(tid,tag),env.DB.prepare("UPDATE united_rosters SET status='confirmed',team_tag=? WHERE tournament_id=? AND team_id=?").bind(tag,tid,teamId),...rows.results.map(x=>env.DB.prepare("UPDATE united_stocks SET team_tag=?,updated=? WHERE player_id=?").bind(tag,stamp(),x.player_id))]);
   return J({ok:true,team_tag:tag,team_id:teamId,players:rows.results.length});
  }
  if(path==='/api/united/apply-tournament'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);
   if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);
   const body=await request.json().catch(()=>({})),tid=String(body.tournament_id||'').trim();
   if(!tid||tid.length>180||!/^[a-zA-Z0-9._:-]+$/.test(tid))return J({error:'올바른 Tournament ID가 필요합니다'},400);
   return J(await unitedApplyTournament(env,tid,Number(body.limit||20)));
  }
  if(path==='/api/united/trade'&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;if(!adminCredential)return J({error:'관리자 인증키가 없습니다'},503);
   if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증이 필요합니다'},403);
   const body=await request.json().catch(()=>({}));return J(await unitedTrade(env.DB,body));
  }
  if(path.startsWith('/api/')&&request.method==='POST'){
   const adminCredential=env.ADMIN_TOKEN||env.ADMIN_PASSWORD;
   if(!adminCredential)return J({error:'관리자 인증키가 현재 실행 중인 Worker에 연결되지 않았습니다. /api/health 확인'},503);
   if(request.headers.get('X-Admin-Token')!==adminCredential)return J({error:'관리자 인증값이 올바르지 않습니다'},403);
   if(Number(request.headers.get('content-length')||0)>(path==='/api/stock/image'||path==='/api/stock/list-with-image'?160000:10000))return J({error:'요청이 너무 큽니다'},413);
   const body=await request.json().catch(()=>({}));
   if(['/api/owner/state','/api/owner/fund','/api/owner/trade'].includes(path))return J(await ownerAction(env,path,body));
   if(path.startsWith('/api/investors/'))return J({error:'시청자 거래 기능이 비활성화되었습니다'},403);

   if(path==='/api/soop/notices/config'){
    const old=await noticeConfig(env.DB),next={...old,auto_check:body.auto_check===true,interval_minutes:10,approval_mode:'optional',daily_cap:2,price_effect_enabled:body.price_effect_enabled===true};
    await env.DB.prepare("INSERT INTO soop_notice_config(k,v) VALUES('active',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify(next)).run();
    return J({ok:true,config:next,collector_authorized:env.SOOP_BOARD_FETCH_APPROVED==='true'});
   }
   if(path==='/api/soop/notices/scan')return J(await scanNoticeBoards(env));
   if(path==='/api/soop/notices/add'){
    const u=new URL(String(body.url||''));if(u.hostname!=='www.sooplive.com')throw Error('SOOP 공식 게시글 주소만 허용');
    const match=u.pathname.match(/^\/station\/([a-zA-Z0-9_-]+)\/post\/(\d+)$/);if(!match)throw Error('공지 URL 형식 오류');
    return J({ok:true,classification:await ingestNotice(env.DB,match[1],match[2],String(body.title||''),u.origin+u.pathname)});
   }
   if(path==='/api/soop/notices/review'){
    await noticeSchema(env.DB);const id=Number(body.id);
    if(!Number.isSafeInteger(id)||id<=0)throw Error('공지 ID 오류');
    if(body.action==='reject'){const r=await env.DB.prepare("UPDATE soop_notice_posts SET status='rejected',reviewed=? WHERE id=? AND status='pending'").bind(stamp(),id).run();return J({ok:!!r.meta?.changes})}
    if(body.action!=='approve')throw Error('승인 또는 거절 선택');
    return J({ok:true,...await applyNotice(env.DB,id)});
   }
   if(path==='/api/market/event'){
    const pct=Number(body.pct),hours=Number(body.hours),title=String(body.title||'돌발 시장 이벤트').trim().slice(0,80);
    if(!Number.isFinite(pct)||Math.abs(pct)>1||!Number.isFinite(hours)||hours<1||hours>72)throw Error('이벤트 변동률은 -1~1%, 지속 시간은 1~72시간');
    const e={title,pct,hours,expires:new Date(Date.now()+hours*3600000).toISOString()};
    await env.DB.prepare("INSERT INTO settings(k,v) VALUES('active_market_event',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify(e)).run();
    return J({ok:true,event:e});
   }
   if(path==='/api/effects/config'){
    const next=validateEffects(body),old=await getEffectConfig(env.DB);
    await env.DB.batch([
     env.DB.prepare("INSERT INTO price_effect_settings(k,v,updated) VALUES('active',?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v,updated=excluded.updated").bind(JSON.stringify(next),stamp()),
     env.DB.prepare('INSERT INTO price_effect_audit(created,previous,next) VALUES(?,?,?)').bind(stamp(),JSON.stringify(old),JSON.stringify(next))
    ]);
    return J({ok:true,config:next});
   }
   if(path==='/api/effects/preview'){
    const config=validateEffects(body.config||await getEffectConfig(env.DB));
    const id=String(body.player_id||''),player=await env.DB.prepare('SELECT id,name,price FROM players WHERE id=?').bind(id).first();
    if(!player)throw Error('선수를 선택해 주세요');
    const history=await env.DB.prepare('SELECT kills,damage,rank,change_pct FROM ticks WHERE player=? AND kills IS NOT NULL ORDER BY id DESC LIMIT 30').bind(id).all();
    const latest=history.results[0];if(!latest)throw Error('경기 기록이 없습니다');
    const priorEffects=await env.DB.prepare('SELECT base_pct FROM price_effect_events WHERE player=? AND match_id=(SELECT match_id FROM ticks WHERE player=? AND kills IS NOT NULL ORDER BY id DESC LIMIT 1)').bind(id,id).first();
    const base=priorEffects?Number(priorEffects.base_pct):Number(latest.change_pct);
    const result=effectCalculation({base,kills:latest.kills,damage:latest.damage,rank:latest.rank,history:history.results.slice(1),marketScore:null},config);
    return J({player,base_pct:base,preview:result,note:'최근 기록의 변동률을 기준으로 한 가상 미리보기이며 저장하지 않습니다. 기존 기록에 추가 효과가 이미 적용되었다면 기록된 원래 변동률을 사용합니다.'});
   }
   if(path==='/api/auth/check')return J({ok:true,message:'관리자 인증 성공'});
   if(path==='/api/soop/candidates')return J({...await soopCandidates(env.DB),provider_configured:!!env.OANOR_API_KEY});
   if(path==='/api/soop/add'){
    await soopSchema(env.DB);
    const raw=String(body.bj_id||'').trim();
    let id=raw;
    if(/^https?:\/\//i.test(raw)){const u=new URL(raw);if(!['play.sooplive.co.kr','bj.afreecatv.com','www.sooplive.co.kr','sooplive.co.kr'].includes(u.hostname))throw Error('SOOP 채널 주소만 입력하세요');id=u.pathname.split('/').filter(Boolean).at(-1)||'';}
    if(!/^[a-zA-Z0-9_-]{2,80}$/.test(id))throw Error('올바른 SOOP 채널 ID 또는 방송 주소를 입력하세요');
    const nick=String(body.bj_nick||'').trim();
    if(!nick||nick.length>80)throw Error('스트리머 이름을 입력하세요 (최대 80자)');
    const old=await env.DB.prepare('SELECT status FROM soop_candidates WHERE bj_id=?').bind(id).first();
    if(old?.status==='approved')throw Error('이미 상장된 스트리머입니다');
    await env.DB.prepare("INSERT INTO soop_candidates(bj_id,bj_nick,title,category,viewers,channel_url,first_seen,last_seen,status) VALUES(?,?,'','직접 등록',0,?,?,?,'pending') ON CONFLICT(bj_id) DO UPDATE SET bj_nick=excluded.bj_nick,last_seen=excluded.last_seen,status='pending'").bind(id,nick,'https://play.sooplive.co.kr/'+id,stamp(),stamp()).run();
    return J({ok:true,bj_id:id});
   }
   if(path==='/api/soop/scan')return J({error:'자동 탐색은 비활성화되었습니다. 원하는 스트리머를 직접 추가하세요.'},410);
   if(path==='/api/soop/reject'){await soopSchema(env.DB);const id=String(body.bj_id||'');const found=await env.DB.prepare('SELECT status FROM soop_candidates WHERE bj_id=?').bind(id).first();if(!found)throw Error('후보를 찾지 못했습니다');if(found.status==='approved')throw Error('이미 상장된 계정은 후보 거절로 삭제할 수 없습니다');await env.DB.prepare("UPDATE soop_candidates SET status='rejected' WHERE bj_id=?").bind(id).run();return J({ok:true});}
   if(path==='/api/soop/approve'){await soopSchema(env.DB);const id=String(body.bj_id||''),name=String(body.pubg_name||'').trim(),platform=String(body.platform||'steam');const found=await env.DB.prepare('SELECT status FROM soop_candidates WHERE bj_id=?').bind(id).first();if(!found||found.status!=='pending')throw Error('승인 대기 중인 후보만 등록할 수 있습니다');if(!name||name.length>64)throw Error('관리자가 확인한 PUBG 게임 닉네임을 입력하세요');const result=await register(env,name,platform);await env.DB.prepare("UPDATE soop_candidates SET status='approved',pubg_name=?,platform=?,player_id=? WHERE bj_id=?").bind(name,platform,result.id,id).run();return J({ok:true,...result});}
   if(path==='/api/stock/image'){
    const id=String(body.player_id||'');
    if(!id||!await env.DB.prepare('SELECT id FROM players WHERE id=?').bind(id).first())throw Error('상장된 종목을 선택하세요');
    await stockImageSchema(env.DB);
    if(body.remove===true){await env.DB.prepare('DELETE FROM stock_images WHERE player_id=?').bind(id).run();return J({ok:true,removed:true})}
    const img=validateStockImage(body.image_data);
    await env.DB.prepare("INSERT INTO stock_images(player_id,image_data,updated) VALUES(?,?,?) ON CONFLICT(player_id) DO UPDATE SET image_data=excluded.image_data,updated=excluded.updated").bind(id,img,stamp()).run();
    return J({ok:true,player_id:id});
   }
   if(path==='/api/stock/list-with-image'){
    const result=await register(env,String(body.name||'').trim(),String(body.platform||'steam'));
    if(body.image_data){
     const img=validateStockImage(body.image_data);await stockImageSchema(env.DB);
     await env.DB.prepare("INSERT INTO stock_images(player_id,image_data,updated) VALUES(?,?,?)").bind(result.id,img,stamp()).run();
    }
    return J({ok:true,...result});
   }
   if(path==='/api/players')return J({ok:true,...await register(env,String(body.name||'').trim(),String(body.platform||'steam'))});
   if(path==='/api/sync')return J({ok:true,status:await sync(env)});
   if(path==='/api/delete'){await env.DB.prepare('DELETE FROM players WHERE id=?').bind(body.id).run();return J({ok:true});}
   if(path==='/api/market/notice'){await marketSchema(env.DB);const title=String(body.title||'').trim(),content=String(body.body||'').trim();if(!title||title.length>100||content.length>1000)throw Error('공시 제목(1~100자)과 내용(최대 1000자)을 입력하세요');await env.DB.prepare('INSERT INTO market_notices(created,title,body,category) VALUES(?,?,?,?)').bind(stamp(),title,content,'운영 공시').run();return J({ok:true});}
   if(path==='/api/collection/toggle'){const off=body.off===true;await env.DB.prepare("INSERT INTO settings(k,v) VALUES('collection_off',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(off?'1':'0').run();return J({ok:true,off});}
   if(path==='/api/market/halt'){const halted=body.halted===true;await env.DB.prepare("INSERT INTO settings(k,v) VALUES('market_halt',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(halted?'1':'0').run();return J({ok:true,market_halted:halted});}
   if(path==='/api/settings'){const w=Number(body.rp_weight);if(!Number.isFinite(w)||w<0||w>100)throw Error('RP 비중은 0~100');await env.DB.prepare("INSERT INTO settings(k,v) VALUES('rp_weight',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(String(w)).run();return J({ok:true});}
  }
  if(path==='/united')return env.ASSETS.fetch(new Request(new URL('/united.html',url),request));
  if(path==='/united-news')return env.ASSETS.fetch(new Request(new URL('/united-news.html',url),request));
  if(path==='/united-api')return env.ASSETS.fetch(new Request(new URL('/united-api.html',url),request));
  if(path==='/admin'||path==='/overlay')return env.ASSETS.fetch(new Request(new URL(`${path}.html`,url),request));
  return env.ASSETS.fetch(request);
 }catch(e){return J({error:String(e.message||e)},400);}
}};
