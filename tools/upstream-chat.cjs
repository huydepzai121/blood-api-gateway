// OpenAI-compatible stand-in upstream for tests
const http=require('http');
const MD='# Title\n\nSome **bold**, *italic* and `code` with a [link](https://example.com).\n\n## List\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n\n> A quote\n\n```js\nconst a = 1;\nconsole.log(a);\n```\n\n| Name | Value |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n\n---\n\nThe end.';
http.createServer((q,s)=>{let b='';q.on('data',d=>b+=d);q.on('end',async()=>{
 if(q.url.startsWith('/v1/models')){s.setHeader('content-type','application/json');return s.end(JSON.stringify({object:'list',data:[{id:'gpt-4o-mini',object:'model',owned_by:'openai'},{id:'gpt-4o',object:'model',owned_by:'openai'}]}))}
 if(q.headers.authorization!=='Bearer sk-upstream'){s.statusCode=401;s.setHeader('content-type','application/json');return s.end(JSON.stringify({error:{message:'Incorrect API key provided',type:'invalid_request_error',code:'invalid_api_key'}}))}
 let r={};try{r=JSON.parse(b)}catch{} const usage={prompt_tokens:12,completion_tokens:34,total_tokens:46};
 const last=JSON.stringify((r.messages||[]).at(-1)?.content||'');
 if(last.includes('fail')){s.statusCode=400;s.setHeader('content-type','application/json');return s.end(JSON.stringify({error:{message:'This model is overloaded',type:'server_error',code:'overloaded'}}))}
 const words=last.includes('markdown')?MD.match(/[\s\S]{1,12}/g):['Xin',' chào',' từ',' mock'];
 if(last.includes('slow'))await new Promise(f=>setTimeout(f,1800));
 if(r.stream){s.writeHead(200,{'content-type':'text/event-stream'});if(last.includes('think'))for(const w of ['The user',' says hello.',' I will greet.']){s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[{index:0,delta:{reasoning_content:w},finish_reason:null}]})+'\n\n');await new Promise(f=>setTimeout(f,400))}
  for(const w of words){s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[{index:0,delta:{content:w},finish_reason:null}]})+'\n\n');await new Promise(f=>setTimeout(f,30))}
  s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\n');if(r.stream_options?.include_usage)s.write('data: '+JSON.stringify({id:'c1',object:'chat.completion.chunk',created:1,model:r.model,choices:[],usage})+'\n\n');return s.end('data: [DONE]\n\n')}
 s.setHeader('content-type','application/json');s.end(JSON.stringify({id:'c1',object:'chat.completion',created:1,model:r.model,choices:[{index:0,message:{role:'assistant',content:last.includes('markdown')?MD:'Xin chào từ mock'},finish_reason:'stop'}],usage}))})}).listen(9100,'127.0.0.1')
