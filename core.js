(function(root){
const weekdays=['Chủ nhật','Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy'];
const id=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2);
const fmt=n=>Number(n||0).toLocaleString('vi-VN')+' đ';
const day=d=>new Date(d+'T12:00:00').getDay();
const dates=(month,days)=>{const [y,m]=month.split('-').map(Number);return Array.from({length:new Date(y,m,0).getDate()},(_,i)=>month+'-'+String(i+1).padStart(2,'0')).filter(d=>days.includes(day(d)))};
const nextMonth=m=>{const [y,n]=m.split('-').map(Number);return n===12?(y+1)+'-01':y+'-'+String(n+1).padStart(2,'0')};
const hours=b=>{const v=t=>{let [h,m]=t.split(':').map(Number);return h*60+m};return (v(b.end)-v(b.start))/60};
const cost=b=>Math.round(hours(b)*b.rate);
const net=p=>p.ledger.reduce((s,t)=>s+(t.type==='in'?t.amount:-t.amount),0);
const paid=p=>p.payments.reduce((s,t)=>s+t.amount,0);
const closeBalance=p=>p.opening+net(p)+paid(p)-p.bookings.reduce((s,b)=>s+cost(b),0);
// Cash-flow and fee allocation are separate. Existing snapshot is the final obligation.
const feeData=p=>p.snapshot||calculate(p);
function outstanding(p){const x=feeData(p);return x.groups.reduce((s,g)=>s+Math.max(0,g.amount-p.payments.filter(t=>t.group===g.id).reduce((a,t)=>a+t.amount,0)),0)}
const projectedClose=p=>closeBalance(p)+outstanding(p);
function loginEmail(value,domain=''){
 const name=String(value||'').trim().toLowerCase();
 if(name.includes('@'))return name;
 const suffix=String(domain||'').trim().replace(/^@/,'').toLowerCase();
 if(!/^[a-z0-9][a-z0-9._+-]*$/.test(name))throw new Error('Tên đăng nhập không hợp lệ.');
 if(!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(suffix))throw new Error('Chưa cấu hình tên miền Username. Vui lòng đăng nhập bằng email.');
 return name+'@'+suffix;
}
function allocate(total,weights){const sum=weights.reduce((s,w)=>s+w,0);if(!sum)return weights.map(()=>0);const raw=weights.map(w=>total*w/sum),out=raw.map(Math.floor);let remaining=total-out.reduce((s,v)=>s+v,0);const order=raw.map((v,i)=>[v-out[i],i]).sort((a,b)=>b[0]-a[0]||a[1]-b[1]);for(let i=0;i<remaining;i++)out[order[i][1]]++;return out}
function calculate(p){
 const days=[...new Set([...p.days,...p.bookings.map(b=>day(b.date))])].sort((a,b)=>a-b);
 const rows=days.map(d=>({day:d,bookings:p.bookings.filter(b=>day(b.date)===d),members:p.roster.filter(m=>m.active&&(p.reg[m.id]||[]).includes(d))}));
 rows.forEach(r=>{r.cost=r.bookings.reduce((s,b)=>s+cost(b),0);r.count=r.members.length;r.hours=r.bookings.reduce((s,b)=>s+hours(b),0)});
 const total=rows.reduce((s,r)=>s+r.cost,0),balance=p.opening,due=Math.max(0,total-balance);
 const errors=[];if(rows.some(r=>r.cost>0&&r.count===0))errors.push('Có ngày đặt sân nhưng không có người đăng ký.');if(!total&&due)errors.push('Không có chi phí sân để phân bổ quỹ âm.');
 const amounts=allocate(due,rows.map(r=>r.cost));let mp=new Map();
 rows.forEach((r,i)=>{r.due=amounts[i];r.per=r.count?r.due/r.count:0;const shares=allocate(r.due,r.members.map(()=>1));r.members.forEach((m,j)=>{if(!mp.has(m.id))mp.set(m.id,{id:m.id,name:m.name,group:m.group||m.id,groupName:m.groupName||m.name,amount:0,days:[]});const x=mp.get(m.id);x.amount+=shares[j];x.days.push(r.day)})});
 let gm=new Map();for(const m of mp.values()){if(!gm.has(m.group))gm.set(m.group,{id:m.group,name:m.groupName,amount:0,members:[]});gm.get(m.group).amount+=m.amount;gm.get(m.group).members.push(m.name)}
 return {rows,total,balance,due,errors,members:[...mp.values()],groups:[...gm.values()],remainingSurplus:Math.max(0,balance-total)};
}
function makePeriod(month,roster,prev,copy=true){const p={month,status:'draft',opening:prev?closeBalance(prev):0,roster:JSON.parse(JSON.stringify(roster)),days:copy&&prev?[...prev.days]:[2,4],reg:{},bookings:[],ledger:[],payments:[],snapshot:null};for(const m of roster)p.reg[m.id]=copy&&prev&&m.active?(prev.reg[m.id]||[]).filter(d=>p.days.includes(d)):[];if(copy&&prev){const unique=new Map();for(const b of prev.bookings){const k=[day(b.date),b.court,b.start,b.end,b.rate,b.venue].join('|');unique.set(k,b)}for(const b of unique.values())for(const d of dates(month,[day(b.date)]))p.bookings.push({...b,id:id(),date:d})}return p}
function demo(){const names=Array.from({length:13},(_,i)=>'Thành viên '+String(i+1).padStart(2,'0'));const members=names.map((name,i)=>({id:'m'+(i+1),name,phone:'',note:'',active:true,group:'m'+(i+1),groupName:name}));const p=makePeriod('2027-01',members,null);p.reg=Object.fromEntries(members.map((m,i)=>[m.id,i===7||i===12?[]:i===8?[2]:[2,4]]));for(const date of dates(p.month,p.days)){p.bookings.push({id:id(),date,venue:'Tân An Huy',court:'Sân 1',start:'19:00',end:'21:00',rate:200000},{id:id(),date,venue:'Tân An Huy',court:'Sân 4',start:'20:00',end:'21:00',rate:200000})}p.opening=-1032000;p.ledger=[{id:id(),date:'2026-12-27',type:'in',amount:80000,note:'Khách chơi vãng lai (mẫu)',person:'Khách mẫu',advance:false,settled:false},{id:id(),date:'2026-12-28',type:'out',amount:80000,note:'Mua vật tư (mẫu)',person:'Quỹ team',advance:false,settled:false}];return {version:1,demo:true,members,periods:{[p.month]:p},selected:p.month}}
function initial(){return {version:1,demo:false,members:[],periods:{},selected:''}}
const api={weekdays,id,fmt,day,dates,nextMonth,hours,cost,net,paid,closeBalance,projectedClose,outstanding,feeData,loginEmail,allocate,calculate,makePeriod,demo,initial};if(typeof module!=='undefined')module.exports=api;root.PickleCore=api
})(globalThis);
