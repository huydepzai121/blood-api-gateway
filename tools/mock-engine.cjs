// A stand-in for a vLLM and an SGLang server, for tests: node tools/mock-engine.cjs [port]
// It wants the key "engine-key". /sglang/... answers like SGLang, everything else like vLLM.
// POST /mode {"metrics": false, "broken": true, "slow": 0} changes how it answers; the counters grow with each reading.
const http = require("http");
const port = Number(process.argv[2] || 9190);
let mode = {}, n = 0;
const metrics = (p) => {
  n += 1;
  const l = `{engine="0",model_name="demo/tiny \\"x\\""}`;
  if (p === "sglang") return `# HELP sglang:num_running_reqs The number of running requests.
# TYPE sglang:num_running_reqs gauge
sglang:num_running_reqs{model_name="demo/tiny"} 3.0
# TYPE sglang:num_queue_reqs gauge
sglang:num_queue_reqs{model_name="demo/tiny"} 1.0
# TYPE sglang:token_usage gauge
sglang:token_usage{model_name="demo/tiny"} 0.28
# TYPE sglang:gen_throughput gauge
sglang:gen_throughput{model_name="demo/tiny"} 86.5
# TYPE sglang:cache_hit_rate gauge
sglang:cache_hit_rate{model_name="demo/tiny",tp_rank="0"} 0.75
# TYPE sglang:num_requests_total counter
sglang:num_requests_total{model_name="demo/tiny"} 88
# TYPE sglang:prompt_tokens_total counter
sglang:prompt_tokens_total{model_name="demo/tiny"} 12800
# TYPE sglang:generation_tokens_total counter
sglang:generation_tokens_total{model_name="demo/tiny"} 6400
# TYPE sglang:cached_tokens_total counter
sglang:cached_tokens_total{model_name="demo/tiny"} 512
# TYPE sglang:time_to_first_token_seconds histogram
sglang:time_to_first_token_seconds_bucket{le="0.1",model_name="demo/tiny"} 1
sglang:time_to_first_token_seconds_bucket{le="+Inf",model_name="demo/tiny"} 88
sglang:time_to_first_token_seconds_sum{model_name="demo/tiny"} 11
sglang:time_to_first_token_seconds_count{model_name="demo/tiny"} 88
`;
  return `# HELP process_start_time_seconds Start time of the process since unix epoch in seconds.
# TYPE process_start_time_seconds gauge
process_start_time_seconds 1.7669e+09
# TYPE python_info gauge
python_info{version="3.12"} 1.0
# TYPE vllm:num_requests_running gauge
vllm:num_requests_running${l} 2.0
# TYPE vllm:num_requests_waiting gauge
vllm:num_requests_waiting${l} 5.0
# TYPE vllm:kv_cache_usage_perc gauge
vllm:kv_cache_usage_perc${l} 0.4213
# TYPE vllm:engine_sleep_state gauge
vllm:engine_sleep_state{engine="0",sleep_state="awake"} 1.0
vllm:engine_sleep_state{engine="0",sleep_state="weights_offloaded"} 0.0
# TYPE vllm:request_success_total counter
vllm:request_success_total{engine="0",finished_reason="stop"} 1200
vllm:request_success_total{engine="0",finished_reason="length"} 34.0
# TYPE vllm:prompt_tokens_total counter
vllm:prompt_tokens_total${l} ${1000000 + n * 500}
# TYPE vllm:generation_tokens_total counter
vllm:generation_tokens_total${l} ${400000 + n * 250}
# TYPE vllm:prefix_cache_queries_total counter
vllm:prefix_cache_queries_total${l} 1000
# TYPE vllm:prefix_cache_hits_total counter
vllm:prefix_cache_hits_total${l} 625
# TYPE vllm:time_to_first_token_seconds histogram
vllm:time_to_first_token_seconds_bucket{le="0.1"} 10
vllm:time_to_first_token_seconds_bucket{le="+Inf"} ${1000 + n}
vllm:time_to_first_token_seconds_sum ${250 + n * 0.5}
vllm:time_to_first_token_seconds_count ${1000 + n}
# TYPE vllm:e2e_request_latency_seconds histogram
vllm:e2e_request_latency_seconds_bucket{le="+Inf"} ${1000 + n}
vllm:e2e_request_latency_seconds_sum ${3200 + n * 2}
vllm:e2e_request_latency_seconds_count ${1000 + n}
`;
};
http.createServer((req, res) => {
  const say = (code, body, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(body); };
  let text = "";
  req.on("data", (d) => (text += d)).on("end", () => {
    if (req.url === "/mode") { mode = JSON.parse(text || "{}"); return say(200, "{}"); }
    const sg = req.url.startsWith("/sglang"), path = sg ? req.url.slice(7) : req.url;
    if (req.headers.authorization !== "Bearer engine-key") return say(401, `{"error":"no"}`);
    if (path === "/health") return say(200, "");
    if (path === "/version" && !sg) return say(200, `{"version":"0.11.2"}`);
    if (path === "/server_info" && sg) return say(200, `{"version":"0.5.6","api_key":"never-show-this"}`);
    if (path === "/v1/models") return say(200, mode.broken ? "<html>" : JSON.stringify({ object: "list", data: [{ id: "tiny-chat", object: "model", root: "demo/tiny-chat-7b", max_model_len: 32768 }, { id: "tiny-lora", root: "", max_model_len: null }] }));
    if (path === "/metrics" && mode.metrics !== false) return say(200, metrics(sg ? "sglang" : "vllm"), "text/plain; version=0.0.4");
    say(404, `{"detail":"Not Found"}`);
  });
}).listen(port, "127.0.0.1", () => console.log("engine on " + port));
