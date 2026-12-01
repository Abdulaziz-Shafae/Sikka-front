const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),ts=require('typescript');
const root=path.resolve(__dirname,'../..'),cache={};
function load(name){if(cache[name])return cache[name];const out={};cache[name]=out;const code=ts.transpileModule(fs.readFileSync(path.join(root,name+'.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;new Function('exports','require','process',code)(out,p=>p.startsWith('.')?load(path.posix.join(path.posix.dirname(name),p)):require(p),process);return out;}
(async()=>{
 process.env.NEXT_PUBLIC_SIKKA_API_URL='/api/backend';
 const client=load('lib/api-client'),payments=load('lib/payment-api');const requests=[];let response={id:2,name:'QA',email:'qa@example.test',role:'USER',emailVerified:true},status=200;
 global.fetch=async(url,options)=>{if(String(url).endsWith('/auth/csrf'))return new Response(JSON.stringify({token:'test-csrf-token'}),{headers:{'Content-Type':'application/json'}});requests.push({url,options});return new Response(JSON.stringify(typeof response==='function'?response(url):response),{status,headers:{'Content-Type':'application/json'}});};
 await client.authenticate('qa@example.test','not-persisted');assert.equal(client.hasAuthentication(),true);assert.equal(requests[0].url,'/api/backend/api/v1/auth/login');assert.equal(requests[0].options.headers.Authorization,undefined);assert.equal(requests[0].options.body.get('username'),'qa@example.test');assert.equal(requests[0].options.credentials,'include');assert.equal(requests[0].options.headers['X-CSRF-TOKEN'],'test-csrf-token');
 response={id:17,status:'PENDING',amountSar:'29.00',verifiedAt:null};const order=await payments.paymentApi.create(9);assert.equal(order.amountSar,29);assert.equal(requests.at(-1).url,'/api/backend/api/v1/payment-order/add/9');
 const config=payments.checkoutConfiguration(order,'pk_test_example','https://sikka.example/payment/return?order=17');assert.equal(config.amount,2900);assert.deepEqual(config.metadata,{order_id:'17'});
 response={...order,status:'PAID',verifiedAt:'2026-10-26T17:00:00',moyasarPaymentId:'payment-123'};const confirmed=await payments.paymentApi.confirm(17,'payment-123');assert.equal(confirmed.status,'PAID');assert.equal(requests.at(-1).options.body,JSON.stringify({paymentId:'payment-123'}));
 assert.throws(()=>payments.checkoutConfiguration({...order,status:'PAID'},'pk_test_example','https://sikka.example/payment/return'));
 assert.throws(()=>payments.checkoutConfiguration(order,'sk_live_do_not_expose','https://sikka.example/payment/return'));
 assert.throws(()=>payments.checkoutConfiguration(order,'pk_test_example','http://sikka.example/payment/return'));
 await assert.rejects(()=>payments.paymentApi.confirm(0,'payment-123'));await assert.rejects(()=>payments.paymentApi.confirm(17,'bad id?'));
 const paidOrder={...order,visitId:9,status:'PAID',verifiedAt:'2026-10-26T17:00:00'};
 response=url=>url.includes('/confirm/')?paidOrder:url.includes('/get/visit/')?[paidOrder]:{readyToGenerate:true,paymentRequired:false,freeRemaining:0,entitlementStatus:'PAID'};
 const destination=await payments.confirmVisitPayment(17,'payment-123',999);assert.equal(destination.visitId,9);assert.equal(destination.returnUrl,'/connect?payment=success#visit/9/preview');assert.equal(destination.preview.entitlementStatus,'PAID');assert.equal(destination.preview.freeRemaining,0);
 response=url=>url.includes('/confirm/')?{...paidOrder,verifiedAt:null}:[paidOrder];await assert.rejects(()=>payments.confirmVisitPayment(17,'payment-123',9));
 response=url=>url.includes('/confirm/')?paidOrder:[];await assert.rejects(()=>payments.confirmVisitPayment(17,'payment-123',9));
 response={message:'Login required'};status=401;await assert.rejects(()=>client.apiRequest('/api/v1/visit/my-visits'),e=>e.status===401);assert.equal(client.hasAuthentication(),false);
 status=200;response={id:3,name:'QA',email:'qa@example.test'};await client.authenticate('qa@example.test','again');client.clearAuthentication();await client.apiRequest('/api/v1/account/me');assert.equal(requests.at(-1).options.headers.Authorization,undefined);
 const nativeSetTimeout=global.setTimeout;
 const backoff=[];
 global.setTimeout=(callback,delay,...args)=>{
  if(delay>=1000&&delay<=8000){backoff.push(delay);return nativeSetTimeout(callback,0,...args);}
  return nativeSetTimeout(callback,delay,...args);
 };
 try{
  const catalog=[{id:1,name:'Ride'}];
  const transient=[502,503,504,new TypeError('Network disconnected'),200];
  let attempts=0;
  global.fetch=async()=>{
   const result=transient[attempts++];
   if(result instanceof Error)throw result;
   return Response.json(catalog,{status:result});
  };
  assert.deepEqual(await client.apiRequest('/api/v1/ride/get'),catalog);
  assert.equal(attempts,5);
  assert.deepEqual(backoff.splice(0),[1000,2000,4000,8000]);

  attempts=0;
  global.fetch=async()=>{attempts++;return Response.json({}, {status:503});};
  await assert.rejects(client.apiRequest('/api/v1/ride/catalog'),e=>e.status===503);
  assert.equal(attempts,6);
  assert.deepEqual(backoff.splice(0),[1000,2000,4000,8000,8000]);

  attempts=0;
  global.fetch=async()=>{attempts++;return Response.json({}, {status:401});};
  await assert.rejects(client.apiRequest('/api/v1/account/me'),e=>e.status===401);
  assert.equal(attempts,1);

  const writes=[];
  global.fetch=async(url,options)=>{
   if(String(url).endsWith('/auth/csrf'))return Response.json({token:'test-csrf-token'});
   writes.push(options.method);
   return Response.json({}, {status:502});
  };
  await assert.rejects(payments.paymentApi.create(9),e=>e.status===502);
  assert.deepEqual(writes,['POST']);
  assert.deepEqual(backoff,[]);
 }finally{global.setTimeout=nativeSetTimeout;}
 // Gateway never accepts a target from the browser, leaks an Authorization header in its response, or forwards cross-origin writes.
 const gateway=load('app/api/backend/[...path]/route');delete process.env.SIKKA_BACKEND_URL;
 assert.equal((await gateway.GET(new Request('https://sikka.example/api/backend/api/v1/account/me'),{params:Promise.resolve({path:['api','v1','account','me']})})).status,503);
 process.env.SIKKA_BACKEND_URL='https://backend.example';const context={params:Promise.resolve({path:['api','v1','payment-order','add','9']})};
 assert.equal((await gateway.POST(new Request('https://sikka.example/api/backend/api/v1/payment-order/add/9',{method:'POST',headers:{Origin:'https://evil.example'}}),context)).status,403);
 const upstream=[];global.fetch=async(url,options)=>{upstream.push({url:String(url),options});return new Response(JSON.stringify({id:17}),{headers:{'Content-Type':'application/json','Set-Cookie':'JSESSIONID=mock-session; Path=/; HttpOnly; SameSite=Lax'}});};
 const result=await gateway.POST(new Request('http://localhost:3000/api/backend/api/v1/payment-order/add/9',{method:'POST',headers:{Host:'sikka.example',Origin:'https://sikka.example',Authorization:'Basic example',Cookie:'other=ignored; JSESSIONID=mock-session','X-CSRF-TOKEN':'test-csrf-token','Content-Type':'application/json'},body:'{}'}),context);
 assert.equal(result.status,200);assert.equal(upstream[0].url,'https://backend.example/api/v1/payment-order/add/9');assert.equal(upstream[0].options.headers.get('authorization'),'Basic example');assert.equal(upstream[0].options.headers.get('x-csrf-token'),'test-csrf-token');assert.match(result.headers.get('set-cookie'),/JSESSIONID=mock-session/);assert.match(result.headers.get('set-cookie'),/HttpOnly/);assert.equal(upstream[0].options.headers.get('cookie'),'JSESSIONID=mock-session');assert.equal(result.headers.get('cache-control'),'no-store');
 assert.equal((await gateway.GET(new Request('https://sikka.example/api/backend/x'),{params:Promise.resolve({path:['api','v1','..','admin']})})).status,400);
 console.log('Passed real request contracts, server-priced payments, server verification, session auth expiry and same-origin gateway protections.');
})().catch(e=>{console.error(e);process.exitCode=1;});
