/* V1.1 — Supabase REST authentication, separate from business state. */
(function(root){
'use strict';
const CONFIG_KEY='pickleball-v11-config', SESSION_KEY='pickleball-v11-session';
class AuthError extends Error { constructor(message,status=0){super(message);this.name='AuthError';this.status=status} }
function read(storage,key){try{return JSON.parse(storage.getItem(key))}catch{return null}}
function write(storage,key,value){try{storage.setItem(key,JSON.stringify(value));return true}catch{return false}}
function remove(storage,key){try{storage.removeItem(key)}catch{}}
function validConfig(input){
 const url=String(input?.supabaseUrl||'').trim().replace(/\/$/,'');
 const key=String(input?.supabaseKey||'').trim();
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url))throw new AuthError('Nhập Project URL Supabase hợp lệ (https://…supabase.co).');
 if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return {supabaseUrl:url,supabaseKey:key};
 // Legacy API key: accept only an anon JWT, never service_role/secret.
 try{const parts=key.split('.');if(parts.length!==3)throw Error();const b=parts[1].replace(/-/g,'+').replace(/_/g,'/');if(JSON.parse(atob(b)).role==='anon')return {supabaseUrl:url,supabaseKey:key}}catch{}
 throw new AuthError('Chỉ nhập Publishable Key (sb_publishable_…) hoặc legacy anon key. Không dùng Secret Key/service_role.');
}
function getConfig(file,storage){
 try{return {...validConfig(file),source:'file'}}catch{}
 try{return {...validConfig(read(storage,CONFIG_KEY)),source:'browser'}}catch{}
 return null;
}
class AuthManager{
 constructor({fetcher=globalThis.fetch.bind(globalThis),configStorage=globalThis.localStorage,sessionStorage=globalThis.sessionStorage,now=()=>Date.now()}={}){
  this.fetcher=fetcher;this.configStorage=configStorage;this.storage=sessionStorage;this.now=now;this.config=null;this.session=null;this.refreshing=null;this.epoch=0;
 }
 configure(config){this.clear();this.config=validConfig(config);return this.config}
 rememberConfig(){return write(this.configStorage,CONFIG_KEY,this.config)}
 forgetConfig(){remove(this.configStorage,CONFIG_KEY)}
 clear(){this.epoch++;this.session=null;this.refreshing=null;remove(this.storage,SESSION_KEY)}
 restore(config){
  this.config=validConfig(config);const record=read(this.storage,SESSION_KEY);
  if(!record||record.url!==this.config.supabaseUrl||record.key!==this.config.supabaseKey||!record.session?.access_token||!record.session?.refresh_token||!Number.isFinite(record.session.expires_at)){this.clear();return false}
  this.session=record.session;return true;
 }
 persist(){return write(this.storage,SESSION_KEY,{url:this.config.supabaseUrl,key:this.config.supabaseKey,session:this.session})}
 accept(data){
  if(!data?.access_token||!data?.refresh_token)throw new AuthError('Supabase không trả về phiên đăng nhập hợp lệ.',401);
  const expiry=Number(data.expires_at)||Math.floor(this.now()/1000)+Number(data.expires_in||3600);
  if(!Number.isFinite(expiry)||expiry<=this.now()/1000)throw new AuthError('Phiên đăng nhập đã hết hạn.',401);
  this.session={access_token:data.access_token,refresh_token:data.refresh_token,expires_at:expiry,email:data.user?.email||this.session?.email||''};
  return this.session;
 }
 async raw(path,options={},token=null,config=this.config){
  if(!config)throw new AuthError('Chưa cấu hình Supabase.');
  const headers={apikey:config.supabaseKey,'Content-Type':'application/json',...(options.headers||{})};
  if(token)headers.Authorization='Bearer '+token;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const res=await this.fetcher(config.supabaseUrl+path,{...options,headers,signal:controller.signal,cache:'no-store'});
   const body=await res.text();let out;try{out=JSON.parse(body)}catch{out=body}
   if(!res.ok)throw new AuthError(out?.msg||out?.message||out?.error_description||out?.error||('Lỗi máy chủ '+res.status),res.status);
   return out;
  }catch(e){if(e instanceof AuthError)throw e;throw new AuthError('Không thể kết nối Supabase. Kiểm tra mạng và Project URL.')}finally{clearTimeout(timer)}
 }
 async login(config,email,password){
  this.configure(config);const epoch=this.epoch;
  const data=await this.raw('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
  if(epoch!==this.epoch)throw new AuthError('Đăng nhập đã bị hủy.',401);
  return this.accept(data);
 }
 async refresh(force=false){
  if(!this.session)throw new AuthError('Vui lòng đăng nhập lại.',401);
  if(this.refreshing)return this.refreshing;
  if(!force&&this.session.expires_at-this.now()/1000>60)return this.session;
  const epoch=this.epoch,refresh_token=this.session.refresh_token;
  const pending=(async()=>{try{
   const data=await this.raw('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:JSON.stringify({refresh_token})});
   if(epoch!==this.epoch)throw new AuthError('Phiên đã kết thúc.',401);
   this.accept(data);this.persist();return this.session;
  }catch(e){if(epoch===this.epoch)this.clear();throw new AuthError('Không thể làm mới phiên. Vui lòng đăng nhập lại.',401)}finally{if(epoch===this.epoch)this.refreshing=null}})();
  this.refreshing=pending;return pending;
 }
 async request(path,options={}){
  const epoch=this.epoch;await this.refresh();
  const oldToken=this.session.access_token;
  try{return await this.raw(path,options,oldToken)}
  catch(e){
   if(e.status!==401)throw e;
   if(epoch!==this.epoch)throw new AuthError('Phiên đã kết thúc.',401);
   if(this.session?.access_token===oldToken)await this.refresh(true);
   if(!this.session||epoch!==this.epoch)throw new AuthError('Phiên đã kết thúc.',401);
   try{return await this.raw(path,options,this.session.access_token)}catch(second){if(second.status===401&&this.epoch===epoch)this.clear();throw second}
  }
 }
 async logout(){
  const session=this.session,config=this.config;this.clear();
  if(!session||!config)return true;
  try{await this.raw('/auth/v1/logout?scope=local',{method:'POST'},session.access_token,config);return true}catch{return false}
 }
}
function validateTeamResponse(rows){
 if(!Array.isArray(rows)||rows.length!==1)throw new AuthError('Không có quyền quản trị hoặc chưa khởi tạo database.',403);
 const s=rows[0].payload;
 if(!s||s.version!==1||s.demo!==false||!Array.isArray(s.members)||!s.periods||!Number.isSafeInteger(rows[0].revision))throw new AuthError('Database chưa có cấu trúc dữ liệu thật hợp lệ.',403);
 return rows[0];
}
const api={AuthManager,AuthError,validConfig,getConfig,validateTeamResponse,CONFIG_KEY,SESSION_KEY};if(typeof module!=='undefined')module.exports=api;root.PickleAuth=api;
})(globalThis);
