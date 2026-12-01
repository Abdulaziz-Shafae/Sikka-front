// Browser authentication uses the backend session via an HttpOnly cookie; credentials are never persisted.
let sessionKnown=false;
export class SikkaApiError extends Error {
 constructor(message:string,public status:number){super(message);this.name='SikkaApiError';}
}
export const apiConfigured=()=>!!process.env.NEXT_PUBLIC_SIKKA_API_URL;
export function clearAuthentication(){sessionKnown=false;}
export function hasAuthentication(){return sessionKnown;}
const recoverableReads=new Set(['/api/v1/ride/get','/api/v1/ride/catalog','/api/v1/account/me']);
const transientStatuses=new Set([502,503,504]);
const retryDelays=[1000,2000,4000,8000,8000];

async function fetchReadWithRecovery(url:string,options:RequestInit,deadline:AbortSignal){
 for(const delay of [...retryDelays,null]){
  const signal=AbortSignal.any([deadline,AbortSignal.timeout(10000)]);
  try{
   const response=await fetch(url,{...options,signal});
   if(delay===null||!transientStatuses.has(response.status))return response;
   void response.body?.cancel().catch(()=>{});
  }catch(error){
   const retryable=error instanceof TypeError||(signal.aborted&&!deadline.aborted);
   if(delay===null||!retryable||deadline.aborted)throw error;
  }
  deadline.throwIfAborted();
  await new Promise<void>((resolve,reject)=>{
   const abort=()=>{clearTimeout(timer);reject(deadline.reason);};
   const timer=setTimeout(()=>{deadline.removeEventListener('abort',abort);resolve();},delay);
   deadline.addEventListener('abort',abort,{once:true});
  });
 }
 throw new Error('تعذر الاتصال بالخدمة. حاول مرة ثانية.');
}
function apiUrl(path:string){
 const base=process.env.NEXT_PUBLIC_SIKKA_API_URL?.replace(/\/$/,'');
 if(!base)throw new Error('لم يتم ضبط اتصال سكة بالخادم');
 if(!path.startsWith('/api/v1/'))throw new Error('مسار الخدمة غير صالح');
 return base+path;
}
async function csrfHeader():Promise<Record<string,string>>{
 const response=await fetch(apiUrl('/api/v1/auth/csrf'),{method:'GET',credentials:'include',cache:'no-store',headers:{Accept:'application/json'}});
 if(!response.ok)throw new SikkaApiError('تعذر تأكيد حماية الجلسة؛ حدّث الصفحة وحاول مرة ثانية.',response.status);
 const value=await response.json();
 if(!value||typeof value!=='object'||!('token' in value)||typeof value.token!=='string'||!value.token.trim())throw new SikkaApiError('تعذر تأكيد حماية الجلسة.',503);
 return {'X-CSRF-TOKEN':value.token};
}
export async function apiResponse(path:string,method='GET',body?:unknown){
 const recoverable=method.toUpperCase()==='GET'&&body===undefined&&recoverableReads.has(path);
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),recoverable?55000:120000);
 try{
  const csrf=['GET','HEAD','OPTIONS'].includes(method.toUpperCase())?{}:await csrfHeader();
  const url=apiUrl(path);
  const options:RequestInit={method,credentials:'include',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json',...csrf,...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body!==undefined?JSON.stringify(body):undefined};
  const response=recoverable?await fetchReadWithRecovery(url,options,controller.signal):await fetch(url,options);
  if(recoverable&&transientStatuses.has(response.status)){
   void response.body?.cancel().catch(()=>{});
   throw new SikkaApiError('الخدمة غير متاحة مؤقتًا. حاول مرة ثانية بعد لحظات.',response.status);
  }
  if(!response.ok){const value=await response.json().catch(()=>null);if(response.status===401)clearAuthentication();throw new SikkaApiError((value&&typeof value==='object'&&'message' in value?String(value.message):'')||(response.status===401?'سجل دخولك لإكمال الطلب':'تعذر إكمال الطلب'),response.status);}
  return response;
 }catch(error){
  if(recoverable&&(error instanceof TypeError||controller.signal.aborted||(error instanceof Error&&error.name==='TimeoutError')))throw new Error('تعذر الاتصال بالخدمة مؤقتًا. حاول مرة ثانية بعد لحظات.');
  if(error instanceof Error&&error.name==='AbortError')throw new Error('انتهت مهلة الاتصال. حدّث حالة الطلب قبل المحاولة مجددًا.');
  throw error;
 }finally{clearTimeout(timeout);}
}
export async function apiRequest(path:string,method='GET',body?:unknown){const response=await apiResponse(path,method,body);return response.status===204?null:response.json();}
export type CurrentAccount={id:number;name:string;email:string;role:'USER'|'ADMIN';emailVerified:boolean};
export async function authenticate(email:string,password:string):Promise<CurrentAccount>{
 clearAuthentication();
 const csrf=await csrfHeader();
 const response=await fetch(apiUrl('/api/v1/auth/login'),{method:'POST',credentials:'include',cache:'no-store',headers:{Accept:'application/json',...csrf,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:email,password})});
 if(!response.ok){const value=await response.json().catch(()=>null);throw new SikkaApiError(value&&typeof value==='object'&&'message' in value?String(value.message):'تعذر تسجيل الدخول',response.status);}
 const account=await apiRequest('/api/v1/account/me') as CurrentAccount;if(!Number.isInteger(account.id)||account.id<=0)throw new Error('تعذر قراءة الحساب');
 sessionKnown=true;return account;
}
export async function logout(){await apiRequest('/api/v1/auth/logout','POST');clearAuthentication();}
