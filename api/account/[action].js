const SUPABASE_URL=(process.env.SUPABASE_URL||'').replace(/\/$/,'');
const SUPABASE_ANON_KEY=process.env.SUPABASE_ANON_KEY||'';
const SUPABASE_SECRET_KEY=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'';

const json=(res,status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data))};
async function readBody(req){let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>1_000_000)throw Object.assign(new Error('İstek çok büyük.'),{status:413})}try{return JSON.parse(raw||'{}')}catch{throw Object.assign(new Error('Bilgi okunamadı.'),{status:400})}}
async function request(path,method='GET',body,{admin=false,token=null,prefer=null}={}){
 const key=admin?SUPABASE_SECRET_KEY:SUPABASE_ANON_KEY;
 const headers={apikey:key,...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{}),...(prefer?{Prefer:prefer}:{})};
 const response=await fetch(SUPABASE_URL+path,{method,headers,body:body?JSON.stringify(body):undefined});
 const text=await response.text();let data={};try{data=JSON.parse(text)}catch{}
 if(!response.ok){const message=data.msg||data.message||data.error_description||data.error||'Hizmet isteği başarısız oldu.';throw Object.assign(new Error(message),{status:response.status,code:data.code})}
 return data
}
const expiry=result=>Math.floor(Date.now()/1000)+(result.expires_in||3600);
const session=result=>result.access_token?{access_token:result.access_token,refresh_token:result.refresh_token,expires_at:expiry(result)}:null;

module.exports=async function handler(req,res){
 if(req.method==='OPTIONS'){res.setHeader('Allow','GET, POST, OPTIONS');return res.status(204).end()}
 const action=req.query?.action;
 if(action==='config')return json(res,200,{configured:!!(SUPABASE_URL&&SUPABASE_ANON_KEY),usernameLoginConfigured:!!SUPABASE_SECRET_KEY,url:SUPABASE_URL,anonKey:SUPABASE_ANON_KEY});
 if(!SUPABASE_URL||!SUPABASE_ANON_KEY)return json(res,503,{error:'Hesap hizmeti henüz bağlanmadı.'});
 try{
  if(action==='signup'&&req.method==='POST'){
   const b=await readBody(req),firstName=String(b.firstName||'').trim(),lastName=String(b.lastName||'').trim(),email=String(b.email||'').trim().toLowerCase(),username=String(b.username||'').trim().toLowerCase(),password=String(b.password||'');
   if(!firstName||!lastName||!email||!username||password.length<8)return json(res,400,{error:'Ad, soyad, e-posta, kullanıcı adı ve en az 8 karakterli şifre gerekli.'});
   if(!/^[a-z0-9._-]{3,24}$/.test(username))return json(res,400,{error:'Kullanıcı adı 3–24 karakter olmalı; İngilizce harf, rakam, nokta, tire veya alt çizgi kullan.'});
   if(!SUPABASE_SECRET_KEY)return json(res,503,{error:'Kayıt için Supabase secret anahtarı henüz Vercel’e eklenmemiş.'});
   let createdUser=null;
   try{
    const result=await request('/auth/v1/signup','POST',{email,password,data:{first_name:firstName,last_name:lastName,full_name:`${firstName} ${lastName}`,username}});
    createdUser=result.user;
    if(!createdUser?.id)throw Object.assign(new Error('Hesap bilgisi alınamadı.'),{status:502});
    await request('/rest/v1/user_profiles','POST',{user_id:createdUser.id,username,email},{admin:true,prefer:'return=minimal'});
    return json(res,200,{user:createdUser,session:session(result)});
   }catch(error){
    if(createdUser?.id)try{await request('/auth/v1/admin/users/'+encodeURIComponent(createdUser.id),'DELETE',null,{admin:true})}catch{}
    if(error.status===409||/duplicate key|unique constraint/i.test(error.message))return json(res,409,{error:'Bu kullanıcı adı veya e-posta zaten kullanılıyor.'});
    if((error.status===400||error.status===404||error.status===406)&&/user_profiles|schema cache|relation/i.test(error.message))return json(res,503,{error:'Supabase kullanıcı adı tablosu henüz kurulmamış. supabase-username-schema.sql dosyasını SQL Editor’da bir kez çalıştır.'});
    throw error;
   }
  }
  if(action==='login'&&req.method==='POST'){
   const b=await readBody(req),identifier=String(b.identifier||b.username||b.email||'').trim(),password=String(b.password||'');
   if(!identifier||!password)return json(res,400,{error:'Kullanıcı adını veya e-postanı ve şifreni gir.'});
   let email=identifier.toLowerCase();
   if(!identifier.includes('@')){
    if(!SUPABASE_SECRET_KEY)return json(res,503,{error:'Kullanıcı adıyla giriş için Supabase secret anahtarı Vercel’e eklenmeli.'});
    const rows=await request('/rest/v1/user_profiles?select=email&username=eq.'+encodeURIComponent(email)+'&limit=1','GET',null,{admin:true});
    if(!rows.length)return json(res,401,{error:'Kullanıcı adı veya şifre hatalı.'});
    email=rows[0].email;
   }
   const result=await request('/auth/v1/token?grant_type=password','POST',{email,password});
   return json(res,200,{user:result.user,session:session(result)});
  }
  if(action==='refresh'&&req.method==='POST'){
   const b=await readBody(req),result=await request('/auth/v1/token?grant_type=refresh_token','POST',{refresh_token:b.refresh_token});
   return json(res,200,{session:session(result)});
  }
  if(action==='me'&&req.method==='GET'){
   const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!token)return json(res,401,{error:'Giriş yapmalısın.'});
   const result=await request('/auth/v1/user','GET',null,{token});return json(res,200,{user:{id:result.id,email:result.email}});
  }
  if(action==='logout'&&req.method==='POST'){
   const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(token)await request('/auth/v1/logout','POST',{}, {token});return json(res,200,{ok:true});
  }
  if(action==='state'&&(req.method==='GET'||req.method==='POST')){
   const token=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!token)return json(res,401,{error:'Giriş yapmalısın.'});
   const user=await request('/auth/v1/user','GET',null,{token});
   if(req.method==='GET'){const rows=await request('/rest/v1/user_progress?select=data&limit=1','GET',null,{token});return json(res,200,{data:rows[0]?.data||null})}
   const b=await readBody(req);if(!b.data||typeof b.data!=='object'||Array.isArray(b.data))return json(res,400,{error:'Kayıt biçimi geçersiz.'});
   await request('/rest/v1/user_progress?on_conflict=user_id','POST',{user_id:user.id,data:b.data,updated_at:new Date().toISOString()},{token,prefer:'resolution=merge-duplicates,return=minimal'});return json(res,200,{ok:true});
  }
  return json(res,404,{error:'İstek bulunamadı.'});
 }catch(error){
  const status=error.status&&error.status<500?error.status:500;
  return json(res,status,{error:status===500?'Hesap hizmetine ulaşılamadı. Yapılandırmayı kontrol et.':error.message});
 }
};
