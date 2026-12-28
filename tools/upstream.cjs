// Stand-in upstream speaking OpenAI, Claude and Gemini on 9101. "tool" in the last user text asks for a tool call; GET /last gives the last request.
const http=require('http');let last={};
http.createServer((q,s)=>{let b='';q.on('data',d=>b+=d);q.on('end',async()=>{
 if(q.url==='/last'){return s.end(JSON.stringify(last))}
 let r={};try{r=JSON.parse(b)}catch{} last={url:q.url,headers:q.headers,body:r};
 const J=(c,o)=>{s.statusCode=c;s.setHeader('content-type','application/json');s.end(JSON.stringify(o))}; const sse=()=>s.writeHead(200,{'content-type':'text/event-stream'}); const w=()=>new Promise(f=>setTimeout(f,15));
 const tool=b.includes('use the tool')&&!/tool_result|"role":"tool"|functionResponse/.test(b);
 if(q.url.startsWith('/v1/messages')){ if(q.headers['x-api-key']!=='sk-up'||!q.headers['anthropic-version'])return J(401,{type:'error',error:{type:'authentication_error',message:'invalid x-api-key'}}); if(!r.max_tokens)return J(400,{type:'error',error:{type:'invalid_request_error',message:'max_tokens: Field required'}});
  const u={input_tokens:10,cache_read_input_tokens:5,cache_creation_input_tokens:0,output_tokens:1}; const block=tool?{type:'tool_use',id:'toolu_1',name:'look',input:{q:'x'}}:{type:'text',text:'Xin chào'};
  if(!r.stream)return J(200,{id:'msg_1',type:'message',role:'assistant',model:r.model,content:[block],stop_reason:tool?'tool_use':'end_turn',stop_sequence:null,usage:{...u,output_tokens:20}});
  sse(); const e=(t,d)=>s.write(`event: ${t}\ndata: ${JSON.stringify({type:t,...d})}\n\n`);
  e('message_start',{message:{id:'msg_1',type:'message',role:'assistant',model:r.model,content:[],stop_reason:null,stop_sequence:null,usage:u}});
  e('content_block_start',{index:0,content_block:tool?{...block,input:{}}:{type:'text',text:''}}); e('ping',{});
  for(const x of tool?['{"q":','"x"}']:['Xin',' chào']){e('content_block_delta',{index:0,delta:tool?{type:'input_json_delta',partial_json:x}:{type:'text_delta',text:x}});await w()}
  e('content_block_stop',{index:0});e('message_delta',{delta:{stop_reason:tool?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:20}});e('message_stop',{});return s.end()}
 if(q.url.includes('/models/')){ if(q.headers['x-goog-api-key']!=='sk-up')return J(400,{error:{code:400,message:'API key not valid',status:'INVALID_ARGUMENT'}});
  const u={promptTokenCount:15,candidatesTokenCount:12,thoughtsTokenCount:8,cachedContentTokenCount:5,totalTokenCount:35}; const o=(parts,x={})=>({candidates:[{content:{role:'model',parts},index:0,...x}],usageMetadata:u,modelVersion:'g',responseId:'resp1'}); const call=[{functionCall:{name:'look',args:{q:'x'}}}];
  if(!q.url.includes('stream'))return J(200,o(tool?call:[{text:'hmm',thought:true},{text:'Xin chào'}],{finishReason:'STOP'}));
  sse(); for(const p of tool?[call]:[[{text:'Xin'}],[{text:' chào'}]]){s.write('data: '+JSON.stringify(o(p))+'\r\n\r\n');await w()} s.write('data: '+JSON.stringify(o([{text:''}],{finishReason:'STOP'}))+'\r\n\r\n');return s.end()}
 if(q.headers.authorization!=='Bearer sk-up')return J(401,{error:{message:'Incorrect API key provided',type:'invalid_request_error',code:'invalid_api_key'}});
 const u={prompt_tokens:15,completion_tokens:20,total_tokens:35,prompt_tokens_details:{cached_tokens:5}}; const tc=[{index:0,id:'call_1',type:'function',function:{name:'look',arguments:'{"q":"x"}'}}];
 if(!r.stream)return J(200,{id:'c1',object:'chat.completion',created:1,model:r.model,choices:[{index:0,message:tool?{role:'assistant',content:null,tool_calls:tc}:{role:'assistant',content:'Xin chào'},finish_reason:tool?'tool_calls':'stop'}],usage:u});
 sse(); const c=(delta,f=null)=>s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[{index:0,delta,finish_reason:f}]})+'\n\n');
 c({role:'assistant',content:''}); if(tool){c({tool_calls:[{...tc[0],function:{name:'look',arguments:''}}]});c({tool_calls:[{index:0,function:{arguments:'{"q":'}}]});c({tool_calls:[{index:0,function:{arguments:'"x"}'}}]})}else for(const x of ['Xin',' chào']){c({content:x});await w()}
 c({},tool?'tool_calls':'stop'); if(r.stream_options?.include_usage)s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[],usage:u})+'\n\n'); s.end('data: [DONE]\n\n');
})}).listen(9101,'127.0.0.1');
