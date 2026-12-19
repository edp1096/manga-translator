#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_WRITE_IMPLEMENTATION
#define CPPHTTPLIB_THREAD_POOL_COUNT 4
#include "platform.hpp"
#include "pipeline.hpp"
#include "exposure.hpp"
#include "torso_mask.hpp"
#include "job_json.hpp"
#include "job_lock.hpp"
#include "cover_restoration.hpp"
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include <atomic>
#include <regex>
#include <csignal>
static volatile std::sig_atomic_t stop_requested=0;
static void request_stop(int){stop_requested=1;}
#ifdef _WIN32
static BOOL WINAPI console_stop(DWORD){stop_requested=1;return TRUE;}
#endif
// Only discard temporary OCR inputs for newly submitted lightweight jobs.
static void discard_light_crops(const fs::path& folder,const json& request){
 if(!request.value("lightweightDisplay",false))return;
 std::error_code ec;
 const auto dir=folder/"crops";
 if(!fs::is_directory(fs::symlink_status(dir,ec)))return;
 for(fs::directory_iterator it(dir,ec),end;!ec&&it!=end;it.increment(ec)){
  if(it->path().extension()==".ppm"&&fs::is_regular_file(it->symlink_status(ec)))fs::remove(it->path(),ec);
 }
}
static bool valid_id(const std::string&s){static const std::regex pattern("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$");return std::regex_match(s,pattern);}
static std::string random_hex(size_t bytes){auto data=secure_bytes(bytes);std::ostringstream out;out<<std::hex<<std::setfill('0');for(auto v:data)out<<std::setw(2)<<int(v);return out.str();}
static std::string job_id(){auto s=random_hex(16);s[12]='4';s[16]="89ab"[std::stoi(s.substr(16,1),nullptr,16)%4];return s.substr(0,8)+"-"+s.substr(8,4)+"-"+s.substr(12,4)+"-"+s.substr(16,4)+"-"+s.substr(20);}
static void atomic_json(const fs::path&p,const json&j){atomic_job_json(p,j);}
static bool token_equal(const std::string&a,const std::string&b){size_t diff=a.size()^b.size();for(size_t i=0;i<std::max(a.size(),b.size());++i)diff|=(i<a.size()?static_cast<unsigned char>(a[i]):0)^(i<b.size()?static_cast<unsigned char>(b[i]):0);return diff==0;}
#ifdef MANGA_HAYAI_TRT
#include "hayai_tensorrt_builder.hpp"
#endif
#ifdef __linux__
#include <cstdio>
#include <fcntl.h>
#include <sys/prctl.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
int run(int argc,char**argv){try{
#ifdef MANGA_HAYAI_TRT
 if(argc==5 && (std::string(argv[1])=="--build-hayai" || std::string(argv[1])=="--build-hayai-v21")){
  const auto model=fs::absolute(fs::u8path(argv[2]));
  const auto output=fs::absolute(fs::u8path(argv[3]));
  hayai_trt::check(cudaSetDevice(std::stoi(argv[4])));
  fs::current_path(model);
  if (std::string(argv[1])=="--build-hayai-v21") {
   using hayai_trt::Graph;
   hayai_trt::build_plan("hayai_encoder.onnx",output/"encoder.plan",Graph::V21Encoder);
   hayai_trt::build_plan("hayai_decoder_kv_prefill.onnx",output/"prefill.plan",Graph::V21Prefill);
   hayai_trt::build_plan("hayai_decoder_kv_step.onnx",output/"decode.plan",Graph::V21Step);
   hayai_trt::V21PageOcr verify(model,output);
   return 0;
  }
  hayai_trt::build_plan("hayai_prefill.onnx",output/"prefill.plan");
  hayai_trt::build_plan("hayai_decode.onnx",output/"decode.plan");
  hayai_trt::PageOcr verify(model,output);
  return 0;
 }
#endif
 const bool cover_mode=argc==4&&std::string(argv[1])=="--cover-restore";
 const bool page_worker=argc==4&&std::string(argv[1])=="--parallel-page"&&valid_id(argv[3]);
 require(page_worker||cover_mode||(argc==3&&std::string(argv[1])=="--root"),"Usage: manga-translator-server --root ABSOLUTE_DATA_DIRECTORY");fs::path root=fs::u8path(argv[2]);require(root.is_absolute(),"Data directory must be absolute");root=root.lexically_normal();
 const auto cover_work=cover_mode?fs::u8path(argv[3]):fs::path{};
 require(!cover_mode||cover_work.is_absolute(),"Cover workspace must be absolute");
 auto config=read_json(cover_mode?cover_work/"request.json":root/"config/native_api.json");
#ifdef _WIN32
 require(config.contains("ort_library"),"Missing selected ONNX Runtime DLL path; update and start through the control app");
 fs::path ort_relative=fs::u8path(config.at("ort_library").get<std::string>());
 require(!ort_relative.empty()&&!ort_relative.is_absolute()&&!ort_relative.has_root_name(),"ONNX Runtime path must be relative to the app folder");
 for(const auto& part:ort_relative)require(part!="..","ONNX Runtime path leaves the app folder");
 manga_ort::library_path=root/ort_relative;
#endif
 manga_ort::initialize();
 if(cover_mode){poster_restore::run(root,cover_work,config);return 0;}

 if(config.value("ocr_backend",std::string("litert"))=="litert"){
  require(config.value("ocr_execution",std::string("cpu"))=="cpu","Hayai INT8 requires CPU; select the ONNX FP32 model for GPU OCR");
  require(config.contains("litert_library"),"Missing LiteRT runtime path; start this engine through the matching control app");
  fs::path relative=fs::u8path(config.at("litert_library").get<std::string>());
  require(!relative.empty()&&!relative.is_absolute()&&!relative.has_root_name(),"LiteRT path must be relative to the app folder");
  for(const auto&part:relative)require(part!="..","LiteRT path leaves the app folder");
  manga_litert::library_path=root/relative;
 }
if(page_worker){
  auto folder=root/config.at("data_dir").get<std::string>()/"jobs"/argv[3];
  auto request=read_json(folder/"request.json");
  atomic_json(folder/"status.json",{{"status","loading_models"}});
  NativePipeline engine(root,config,false);
  auto progress=[&](std::string phase){atomic_json(folder/"status.json",{{"status",phase}});};
  auto dictionary=request.value("dictionary",json::object());
  json geometry;
  auto result=engine.process(folder,request.at("target").get<std::string>(),progress,dictionary,
                             request.value("contextFonts",false),request.value("contextReview",false),
                             request.value("displayGeometry",false)?&geometry:nullptr);
  discard_light_crops(folder,request);
  if(!geometry.is_null())result["displayGeometry"]=std::move(geometry);
  if(dictionary.contains("entries")&&result.value("nameWarnings",json::array()).empty())result["nameDictionary"]={{"id",dictionary.value("id",std::string{})},{"revision",dictionary.value("revision",std::string{})}};
  result["maxRssMiB"]=peak_rss_mib();atomic_json(folder/"result.json",result);return 0;
 }
const std::string listen_host=config.at("host");require(listen_host=="127.0.0.1"||listen_host=="0.0.0.0","Invalid API listen address");int port=config.at("port");require(port>1024&&port<65536,"Invalid port");require(fs::is_regular_file(root/config.at("layout_model").get<std::string>()),"Layout model missing");require(fs::is_directory(root/config.at("ocr_dir").get<std::string>()),"OCR directory missing");fs::path data=root/config.at("data_dir").get<std::string>(),jobs=data/"jobs";fs::create_directories(jobs);private_permissions(data,true);auto tokenfile=data/"access-token";if(!fs::exists(tokenfile)){std::ofstream f(tokenfile);f<<random_hex(32)<<'\n';require(bool(f),"Cannot write API token");}private_permissions(tokenfile,false);std::string token="Bearer "+strip(read_text(tokenfile));require(token.size()>32,"API token is too short");
 std::mutex mutex,upload_mutex,inference_mutex;std::condition_variable cv;std::deque<std::pair<std::string,std::string>> queue;std::set<std::string> active;std::map<std::string,std::shared_ptr<JobLease>> job_leases;std::map<std::string,std::string> terminal_errors;std::atomic<bool> stopping{false};
 auto cleanup=[&](){
  std::unique_lock<std::mutex> maintenance(inference_mutex,std::try_to_lock);if(!maintenance.owns_lock())return;
  int days=0;const auto policy=data/"job-policy.json";
  if(fs::exists(policy)){try{const auto value=read_json(policy).at("retentionDays");if(!value.is_number_integer())return;days=value.get<int>();}catch(...){return;}}
  if(days<=0||days>365)return;
  const auto now=fs::file_time_type::clock::now();
  for(const auto& entry:fs::directory_iterator(jobs)){
   const auto id=entry.path().filename().string();if(!valid_id(id))continue;
   JobLease lease(jobs,id,true);if(!lease)continue;
   std::error_code ec;
   if(entry.is_symlink(ec)||ec||!fs::is_directory(entry.path(),ec)||ec||fs::exists(entry.path()/"keep.json",ec)||ec)continue;
   const auto modified=fs::last_write_time(entry.path(),ec);if(ec||now-modified<=std::chrono::hours(24*days))continue;
   std::lock_guard<std::mutex> lock(mutex);if(active.count(id))continue;
   std::lock_guard<std::mutex> files_lock(job_json_mutex());fs::remove_all(entry.path(),ec);
  }
 };cleanup();
 for(const auto& entry:fs::directory_iterator(jobs)){
  const auto& folder=entry.path();
  const auto id=folder.filename().string();
  if(!valid_id(id)||entry.is_symlink()||!entry.is_directory())continue;
  const auto status=folder/"status.json";
  if(!fs::is_regular_file(fs::symlink_status(status)))continue;
  const auto phase=read_json(status).value("status","");
  if(phase=="done"||phase=="error")continue;
  JobLease lease(jobs,id,true);
  if(!lease||fs::is_symlink(folder/"status.json.tmp"))continue;
  // A worker commits result.json atomically before the parent marks it done.
  // Preserve a finished queued page if a restart fell between these writes.
  const auto request=folder/"request.json",result=folder/"result.json";
  if(fs::is_regular_file(fs::symlink_status(request))&&fs::is_regular_file(fs::symlink_status(result))){
   const auto metadata=json::parse(std::ifstream(request),nullptr,false);
   if(metadata.contains("reservedID")&&metadata.at("reservedID")==id){
    const auto saved=json::parse(std::ifstream(result),nullptr,false);
    if(saved.contains("regions")&&saved.at("regions").is_array()&&saved.contains("target")&&
       metadata.contains("target")&&saved.at("target")==metadata.at("target")){
     atomic_json(status,{{"status","done"}});continue;
    }
   }
  }
  atomic_json(status,{{"status","error"},{"error","Server restarted. Retry this page."}});
 }
 NativePipeline pipeline(root,config);std::atomic<size_t> manual_active{0};httplib::Server server;
 server.set_socket_options([](auto sock){int enabled=1;
#ifdef _WIN32
  setsockopt(sock,SOL_SOCKET,SO_EXCLUSIVEADDRUSE,reinterpret_cast<const char*>(&enabled),sizeof(enabled));
#else
  setsockopt(sock,SOL_SOCKET,SO_REUSEADDR,&enabled,sizeof(enabled));
#endif
 });server.set_payload_max_length(25*1024*1024);server.set_read_timeout(30);server.set_write_timeout(30);server.set_keep_alive_max_count(20);
 auto reply=[](httplib::Response&r,const json&j,int status=200){r.status=status;r.set_content(j.dump(-1,' ',false,json::error_handler_t::replace),"application/json; charset=utf-8");r.set_header("Cache-Control","no-store");};
 auto device_authorized=[&](const std::string& header){
  if(header.rfind("Bearer ",0)!=0||header.size()!=71)return false;
  try{const auto registry=read_json(data/"devices.json");const auto now=std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
   for(const auto& device:registry.value("devices",json::array()))if(device.value("expires",int64_t(0))>now&&token_equal(header,"Bearer "+device.value("apiToken",std::string{})))return true;
  }catch(...){ }return false;
 };
 server.set_pre_routing_handler([&](const httplib::Request&req,httplib::Response&res){auto origin=req.get_header_value("Origin");if(origin.rfind("chrome-extension://",0)==0){res.set_header("Access-Control-Allow-Origin",origin);res.set_header("Access-Control-Allow-Methods","GET,POST,OPTIONS");res.set_header("Access-Control-Allow-Headers","Authorization,Content-Type");res.set_header("Access-Control-Allow-Private-Network","true");res.set_header("Vary","Origin");}if(req.method=="OPTIONS"){res.status=204;return httplib::Server::HandlerResponse::Handled;}if(req.path.rfind("/api/",0)==0&&!token_equal(req.get_header_value("Authorization"),token)&&!device_authorized(req.get_header_value("Authorization"))){reply(res,{{"error","Invalid access token"}},401);return httplib::Server::HandlerResponse::Handled;}return httplib::Server::HandlerResponse::Unhandled;});
 server.set_exception_handler([&](const httplib::Request&,httplib::Response&res,std::exception_ptr ep){try{std::rethrow_exception(ep);}catch(const std::exception&e){reply(res,{{"error",std::string(e.what()).substr(0,1000)}},500);}catch(...){reply(res,{{"error","Internal error"}},500);}});
 server.Get("/health",[&](const httplib::Request&,httplib::Response&res){std::lock_guard<std::mutex> lock(mutex);reply(res,{{"ok",true},{"version","0.7.21-native"},{"native",true},{"pageOcrEngine",config.value("page_ocr_engine",std::string("default"))},{"jobLocksVersion",1},{"jobStore",jobs.u8string()},{"restorationBackend",config.value("inpaint_backend",std::string("onnx"))},{"restorationReady",bool(pipeline.resident_restorer)},{"active",active.size()+manual_active.load()},{"maxRssMiB",peak_rss_mib()},{"models",{{"layout",config.at("layout_model")},{"ocr",config.at("ocr_dir")},{"ocrBackend",config.value("ocr_backend",std::string("litert"))},{"translation",config.at("llm_model")}}}});});
 const int slots=std::clamp(config.value("parallel_pages",0),0,10);
#if defined(__linux__) && defined(__aarch64__)
 const bool server_queue=slots>1;
#else
 const bool server_queue=false;
#endif
 std::set<std::string> reviews;
 // Display requests can overlap language reviews. Leave threads for status,
 // cancellation, and other short requests when both groups are busy.
 if(slots>1)server.new_task_queue=[slots]{return new httplib::ThreadPool(2*slots+4);};
 std::deque<std::string> parallel_queue;
 auto capacity=[&](){
  if(slots<2)return 0;
  httplib::Client ctl("127.0.0.1",config.value("control_port",8794));ctl.set_connection_timeout(1);ctl.set_read_timeout(3);
  auto response=ctl.Get("/api/parallel-hardware");
  if(!response||response->status!=200)return 0;
  auto state=json::parse(response->body,nullptr,false);
  return state.is_object()?std::clamp(state.value("available",0),0,slots):0;
 };
 // Called with mutex held. The controller reports how many *additional*
 // page models fit in current free memory. Keep reservations for workers
 // still loading models, then count only their occupied language slots.
 auto available_pages=[&](int memory_slots){
  const int language_slots=slots-int(active.size()+reviews.size());
  if(memory_slots<=0||language_slots<=0)return 0;
  if(memory_slots>=int(active.size())+language_slots)return language_slots;
  for(const auto& id:active){
   std::ifstream input(jobs/id/"status.json");
   const auto state=json::parse(input,nullptr,false);
   if(!state.is_object()||state.value("status",std::string{})!="translating")--memory_slots;
  }
  return std::clamp(memory_slots,0,language_slots);
 };
 server.Get("/api/parallel-pages",[&](const httplib::Request&,httplib::Response& res){
  const int free=capacity();
  std::lock_guard<std::mutex> lock(mutex);
  json state={{"available",available_pages(free)},{"limit",slots}};
  if(server_queue)state["serverQueue"]=1;
  reply(res,state);
 });
 server.Post("/api/jobs",[&](const httplib::Request&req,httplib::Response&res){
  if(stopping){reply(res,{{"error","Server stopping"}},503);return;}
  if(!req.has_file("image")){reply(res,{{"error","Missing image"}},400);return;}
  const bool draft=req.has_file("draft")&&req.get_file_value("draft").content=="true";
  const bool parallel=!draft&&req.has_file("parallel")&&req.get_file_value("parallel").content=="true";
  const bool reserved=req.has_file("reservedID");
  std::string id;
  if(reserved){
   // cpp-httplib fills remote_addr from getpeername, independently of headers.
   if(req.remote_addr.rfind("127.",0)!=0&&req.remote_addr!="::1"){
    reply(res,{{"error","Reserved job IDs require a loopback connection"}},403);return;
   }
   id=req.get_file_value("reservedID").content;
   if(!server_queue||!parallel||req.files.count("parallel")!=1||req.files.count("reservedID")!=1||id.size()!=36||!valid_id(id)){
    reply(res,{{"error","Invalid reserved parallel job"}},400);return;
   }
  }
  const std::string target=req.has_file("target")?req.get_file_value("target").content:(req.has_param("target")?req.get_param_value("target"):"Korean");
  if(target!="Korean"&&target!="English"&&target!="Japanese"&&target!="Chinese"){reply(res,{{"error","Unsupported target language"}},400);return;}
  json dictionary=json::object();try{if(req.has_file("dictionary"))dictionary=checked_dictionary(json::parse(req.get_file_value("dictionary").content),target);}catch(const std::exception& error){reply(res,{{"error",error.what()}},400);return;}
  std::lock_guard<std::mutex> upload_lock(upload_mutex);
  // A retry after a lost response must find its job even if all slots are full.
  if(reserved&&fs::exists(fs::symlink_status(jobs/id))){
   reply(res,{{"error","Job already exists"}},409);return;
  }
  if(parallel){
   const int free=capacity();
   std::lock_guard<std::mutex> lock(mutex);
   if(reserved&&active.count(id)){reply(res,{{"error","Job already exists"}},409);return;}
   if(available_pages(free)==0){reply(res,{{"error","Parallel slots busy"}},429);return;}
  }
  if(!draft&&!parallel){std::lock_guard<std::mutex> lock(mutex);if(active.size()>=8||(slots>1&&active.size()+reviews.size()>=size_t(slots))){reply(res,{{"error","Queue full; retry shortly"}},429);return;}}
  if(available_kib()<(draft?512:3*1024)*1024){reply(res,{{"error","Insufficient available memory; retry when other workloads finish"}},503);return;}
  const auto& raw=req.get_file_value("image").content;if(raw.size()>24*1024*1024){reply(res,{{"error","Image exceeds 24 MiB"}},413);return;}
  PageImage im;try{im=decode_upload(raw);}catch(const std::exception&e){reply(res,{{"error",e.what()}},400);return;}
  if(!reserved)id=job_id();
  auto job_lease=std::make_shared<JobLease>(jobs,id);require(bool(*job_lease),"Job is in use");
  // The controller knows the ID before submission. Publish only complete
  // uploads, and never run error cleanup against a caller-supplied path.
  const auto folder=reserved?jobs/(".upload-"+random_hex(16)):jobs/id;
  require(fs::create_directory(folder),"Cannot create job directory");
  try{
   write_png(folder/"original.png",im.width,im.height,3,im.rgb.data());
   json metadata={{"target",target},{"backend","native-local"},{"dictionary",dictionary},{"contextFonts",target=="Korean"&&req.has_file("contextFonts")&&req.get_file_value("contextFonts").content=="true"}};
   if(draft)metadata["draft"]=true;
   if(req.has_file("lightweightDisplay")&&req.get_file_value("lightweightDisplay").content=="true")metadata["lightweightDisplay"]=true;
   if(reserved)metadata["reservedID"]=id;
   if(parallel&&req.has_file("displayGeometry")&&req.get_file_value("displayGeometry").content=="true")metadata["displayGeometry"]=true;
   if(target=="Korean"&&req.has_file("contextReview")&&req.get_file_value("contextReview").content=="true")metadata["contextReview"]=true;
   for(const auto* key:{"title","pageURL","sourceURL","page"})if(req.has_file(key)){
    const auto value=req.get_file_value(key).content;if(value.size()>8192)continue;
    if(std::string(key)=="page"){try{const int page=std::stoi(value);if(page>0&&page<=100000)metadata[key]=page;}catch(...){}}else metadata[key]=value;
   }
   atomic_json(folder/"request.json",metadata);
   if(draft){
    // A manual editing page has source assets but no detector/OCR/LLM work.
    if(!clean_delta::save(folder,im.width,im.height,im.rgb,im.rgb))fs::copy_file(folder/"original.png",folder/"cleaned.png");
    const std::vector<uint8_t> mask(size_t(im.width)*im.height,0);write_png(folder/"mask.png",im.width,im.height,1,mask.data());
    const json result={{"width",im.width},{"height",im.height},{"target",target},{"regions",json::array()},{"displayVersion",2},{"manualDraft",true}};
    atomic_json(folder/"result.json",result);atomic_json(folder/"status.json",{{"status","done"}});
    reply(res,{{"id",id},{"result",result}});return;
   }
   atomic_json(folder/"status.json",{{"status","queued"}});
  }catch(...){std::error_code ignored;fs::remove_all(folder,ignored);throw;}
  {
   std::lock_guard<std::mutex> lock(mutex);
#if defined(__linux__) && defined(__aarch64__)
   if(reserved){
    // A file, directory or dangling symlink could appear after the early check.
    // Ordinary rename would replace an existing empty directory.
    const bool shutdown=stopping||stop_requested;
    if(shutdown||::renameat2(AT_FDCWD,folder.c_str(),AT_FDCWD,(jobs/id).c_str(),RENAME_NOREPLACE)!=0){
     const int error=errno;
     std::error_code ignored;fs::remove_all(folder,ignored);
     if(shutdown){reply(res,{{"error","Server stopping"}},503);return;}
     if(error==EEXIST||error==ENOTEMPTY){reply(res,{{"error","Job already exists"}},409);return;}
     throw std::system_error(error,std::generic_category(),"Cannot publish job");
    }
    terminal_errors.erase(id);
   }
#endif
   active.insert(id);job_leases[id]=job_lease;
   if(parallel)parallel_queue.push_back(id);else queue.emplace_back(id,target);
  }
  cv.notify_all();reply(res,{{"id",id}});
 });
 server.Get(R"(/api/jobs/([0-9a-f-]+))",[&](const httplib::Request&req,httplib::Response&res){std::string id=req.matches[1];if(!valid_id(id)||!fs::is_directory(jobs/id)){reply(res,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,id);if(!job_lease){reply(res,{{"error","Job is being deleted; retry later"}},409);return;}if(!valid_id(id)){reply(res,{{"error","Not found"}},404);return;}{std::lock_guard<std::mutex> lock(mutex);const auto failure=terminal_errors.find(id);if(failure!=terminal_errors.end()){reply(res,{{"status","error"},{"error",failure->second}});return;}}auto s=read_job_snapshot(jobs/id);if(s.is_null()){reply(res,{{"error","Not found"}},404);return;}reply(res,s);});
 server.Get(R"(/api/jobs/([0-9a-f-]+)/([^/]+))",[&](const httplib::Request&req,httplib::Response&res){std::string id=req.matches[1],name=req.matches[2];if(!valid_id(id)||!fs::is_directory(jobs/id)){reply(res,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,id);if(!job_lease){reply(res,{{"error","Job is being deleted; retry later"}},409);return;}if(name=="cleaned.png"&&!fs::exists(jobs/id/name)&&fs::is_regular_file(jobs/id/"cleaned.delta")){
  try{
   // Legacy readers need a full PNG. Serialize this memory-heavy path only.
   static std::mutex legacy_png;
   std::lock_guard<std::mutex> guard(legacy_png);
   auto page=load_page(jobs/id/"original.png");
   clean_delta::apply(jobs/id,page.width,page.height,page.rgb);
   std::string png;
   auto emit=[](void* dest,void* buf,int n){static_cast<std::string*>(dest)->append(static_cast<char*>(buf),n);};
   require(stbi_write_png_to_func(emit,&png,page.width,page.height,3,page.rgb.data(),page.width*3)!=0,"PNG encoding failed");
   res.set_content(std::move(png),"image/png");res.set_header("Cache-Control","no-store");
  }catch(const std::exception&){reply(res,{{"error","Cannot restore cleaned page"}},500);}
  return;
 }
 if(!valid_id(id)||(name!="original.png"&&name!="cleaned.png"&&name!="mask.png"&&name!="result.json"&&name!="restored-v1.png"&&name!="restored-sfx-v1.png"&&!std::regex_match(name,std::regex("manual-[0-9a-f]{32}\\.png")))||!fs::is_regular_file(jobs/id/name)){reply(res,{{"error","Not found"}},404);return;}res.set_content(read_text(jobs/id/name),name=="result.json"?"application/json":"image/png");res.set_header("Cache-Control","no-store");});
 // A display slot owns its pipeline until the request finishes. Even legacy
 // requests reserve the job here, since they write the same caches and crops.
 struct DisplaySlot {std::string job;std::unique_ptr<NativePipeline> engine;};
 std::vector<DisplaySlot> displays(std::max(1,slots));
 auto display=[&](const httplib::Request& request,httplib::Response& response,
                  const std::string& id,int minimum_gib,auto render){
  const bool parallel=slots>1&&request.get_param_value("parallel")=="1";
  const int limit=parallel?capacity():int(displays.size());
  std::unique_lock<std::mutex> legacy(inference_mutex,std::defer_lock);
  if(!parallel&&!legacy.try_lock()){reply(response,{{"error","Another engine task is running"}},409);return;}
  if(stopping||stop_requested||request.is_connection_closed()||available_kib()<minimum_gib*1024*1024){
   reply(response,{{"error","Engine is unavailable; retry later"}},503);return;
  }
  DisplaySlot* slot=nullptr;
  {
   std::lock_guard<std::mutex> guard(mutex);
   if(active.count(id)){reply(response,{{"error","Translation is running; retry after it finishes"}},409);return;}
   int busy=0;
   for(auto& item:displays){
    if(item.job==id){reply(response,{{"error","Display work is running for this page"}},409);return;}
    if(!item.job.empty())++busy;
    else if(!slot)slot=&item;
   }
   if(!slot||busy>=limit){reply(response,{{"error","Display slots busy"}},409);return;}
   slot->job=id;
   ++manual_active;
  }
  struct DisplayActivity {
   std::mutex& mutex;
   DisplaySlot& slot;
   std::atomic<size_t>& active;
   ~DisplayActivity(){std::lock_guard<std::mutex> guard(mutex);slot.job.clear();--active;}
  } activity{mutex,*slot,manual_active};
  if(parallel&&!slot->engine){
   slot->engine=std::make_unique<NativePipeline>(root,config,false);
   // LibTorch serializes only the forward pass inside manga_lama_run.
   // Loading additional copies also modifies process-wide Torch settings.
   slot->engine->resident_restorer=pipeline.resident_restorer;
  }
  auto check=[&](){require(!stopping&&!stop_requested&&!request.is_connection_closed(),"Display stopped; retry later");};
  check();
  const auto result=render(parallel?*slot->engine:pipeline,check);
  release_heap();
  reply(response,result);
 };
 server.Post(R"(/api/jobs/([0-9a-f-]+)/restoration)",[&](const httplib::Request& request,httplib::Response& response){
  const std::string id=request.matches[1];if(!valid_id(id)||!fs::is_directory(jobs/id)){reply(response,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,id);if(!job_lease){reply(response,{{"error","Job is being deleted; retry later"}},409);return;}if(!valid_id(id)||!fs::is_regular_file(jobs/id/"result.json")){reply(response,{{"error","Not found"}},404);return;}
  display(request,response,id,2,[&](NativePipeline& engine,const auto& check){
   const auto sounds=request.get_param_value("sounds");
   if(sounds=="only"&&(!fs::is_regular_file(root/"models/manga-text-segmentation/segment.onnx")||
                       !fs::is_regular_file(root/"models/manga-text-segmentation/model.safetensors")))
    return json{{"soundModelMissing",true}};
   return engine.restore_outside(jobs/id,check,sounds=="1"||sounds=="only");
  });
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/restoration/manual)",[&](const httplib::Request& request,httplib::Response& response){
  const std::string id=request.matches[1];if(!valid_id(id)||!fs::is_directory(jobs/id)){reply(response,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,id);if(!job_lease){reply(response,{{"error","Job is being deleted; retry later"}},409);return;}if(!valid_id(id)||!fs::is_regular_file(jobs/id/"original.png")||!fs::is_regular_file(jobs/id/"result.json")){reply(response,{{"error","Not found"}},404);return;}
  json input;try{require(request.body.size()<=4*1024*1024,"Manual mask is too large");input=json::parse(request.body);const auto result=read_json(jobs/id/"result.json");checked_manual_mask(input,result.at("width"),result.at("height"));}catch(const std::exception& e){reply(response,{{"error",e.what()}},400);return;}
  display(request,response,id,2,[&](NativePipeline& engine,const auto& check){
   return engine.restore_manual(jobs/id,input,"manual-"+random_hex(16)+".png",check);
  });
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/exposure)",[&](const httplib::Request& req,httplib::Response& res){
  const std::string id=req.matches[1];const auto folder=jobs/id;
  if(!valid_id(id)||!fs::is_regular_file(folder/"original.png")){reply(res,{{"error","Not found"}},404);return;}
  JobLease lease(jobs,id);if(!lease){reply(res,{{"error","Job is being deleted"}},409);return;}
  const auto cached=folder/"exposure-v1.json";
  if(fs::is_regular_file(cached)){
   const auto saved=read_json(cached);
   if(saved.is_object()&&saved.value("detectorRevision",0)>=manga_cover::detector_revision){
    reply(res,saved);return;
   }
  }
  const auto models=root/"models/exposure";
  if(!fs::is_regular_file(models/"tagger.onnx")||!fs::is_regular_file(models/"dino.onnx")){reply(res,{{"error","관리 페이지의 모델 설정에서 노출 가림 모델을 다운로드하세요."}},422);return;}
  std::unique_lock<std::mutex> lock(inference_mutex,std::try_to_lock);
  if(!lock.owns_lock()){reply(res,{{"error","다른 작업이 진행 중입니다."}},409);return;}
  if(stopping||available_kib()<2*1024*1024){reply(res,{{"error","노출 분석에 사용할 메모리가 부족합니다."}},503);return;}
  struct Activity{std::atomic<size_t>& n;Activity(std::atomic<size_t>& count):n(count){++n;}~Activity(){--n;}} activity(manual_active);
  const auto result=manga_cover::detect(models,load_page(folder/"original.png"),std::clamp(config.value("threads",2),1,4));
  atomic_json(cached,result);release_heap();reply(res,result);
 });
 server.Get("/api/torso-mask/capability",[&](const httplib::Request&,httplib::Response& res){
  reply(res,torso_mask::capability(root/"models/torso",config.value("control_port",8794)));
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/torso-mask)",[&](const httplib::Request& req,httplib::Response& res){
  const std::string id=req.matches[1];
  const auto folder=jobs/id, source=folder/"original.png", exposure=folder/"exposure-v1.json", cached=folder/"torso-onnx-v1.json";
  if(!valid_id(id)||!fs::is_regular_file(source)){reply(res,{{"error","Not found"}},404);return;}
  JobLease lease(jobs,id);
  if(!lease){reply(res,{{"error","Job is being deleted; retry later"}},409);return;}
  if(!fs::is_regular_file(exposure)){reply(res,{{"error","노출 가림 검사를 먼저 실행하세요"}},409);return;}
  const auto guides=read_json(exposure);
  const int width=guides.value("width",0), height=guides.value("height",0), revision=guides.value("detectorRevision",0);
  if(width<=0||height<=0||revision<manga_cover::detector_revision){
   reply(res,{{"error","현재 API에서 노출 가림 검사를 다시 실행하세요"}},409);return;
  }
  if(fs::is_regular_file(cached)){
   try{
    auto saved=read_json(cached);
    if(torso_mask::valid(saved,width,height,revision)){reply(res,saved);return;}
   }catch(...){}
  }
  std::unique_lock<std::mutex> lock(inference_mutex,std::try_to_lock);
  if(!lock.owns_lock()){reply(res,{{"error","다른 작업이 진행 중입니다."}},409);return;}
  if(stopping||req.is_connection_closed()){reply(res,{{"error","몸통 가림 검사가 중지되었습니다"}},503);return;}
  const auto models=root/"models/torso";
  auto capability=torso_mask::capability(models,config.value("control_port",8794));
  if(!capability.value("ready",false)){
   reply(res,{{"error",capability.value("reason",std::string("몸통 마스크 생성에 필요한 GPU가 없습니다"))}},503);return;
  }
  struct Activity{std::atomic<size_t>& n;Activity(std::atomic<size_t>& value):n(value){++n;}~Activity(){--n;}} activity(manual_active);
  const auto result=torso_mask::generate(models,load_page(source),guides,config.value("gpu_index",0),
                                         std::clamp(config.value("threads",2),1,4));
  if(!torso_mask::valid(result,width,height,revision)){
   reply(res,{{"error","몸통 마스크 응답이 올바르지 않습니다"}},502);return;
  }
  atomic_json(cached,result);
  reply(res,result);
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/bubbles)",[&](const httplib::Request& request,httplib::Response& response){
  const std::string identifier=request.matches[1];if(!valid_id(identifier)||!fs::is_directory(jobs/identifier)){reply(response,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,identifier);if(!job_lease){reply(response,{{"error","Job is being deleted; retry later"}},409);return;}
  if(!valid_id(identifier)||!fs::is_regular_file(jobs/identifier/"original.png")){reply(response,{{"error","Not found"}},404);return;}
  display(request,response,identifier,3,[&](NativePipeline& engine,const auto&){
   return engine.bubbles(jobs/identifier);
  });
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/recognize-region)",[&](const httplib::Request& request,httplib::Response& response){
  const std::string id=request.matches[1];if(!valid_id(id)||!fs::is_regular_file(jobs/id/"original.png")||!fs::is_regular_file(jobs/id/"request.json")){reply(response,{{"error","Not found"}},404);return;}
  JobLease lease(jobs,id);if(!lease){reply(response,{{"error","Job is being deleted; retry later"}},409);return;}
  json input;try{require(request.body.size()<=256*1024,"Recognition request is too large");input=json::parse(request.body);manual_recognition::checked(input);const auto metadata=read_json(jobs/id/"request.json");if(input.contains("dictionary"))checked_dictionary(input.at("dictionary"),metadata.value("target",std::string("Korean")));}catch(const std::exception& e){reply(response,{{"error",e.what()}},400);return;}
  {std::lock_guard<std::mutex> guard(mutex);if(!active.empty()){reply(response,{{"error","번역 작업이 끝난 뒤 영역 재인식을 실행하세요."}},409);return;}}
  std::unique_lock<std::mutex> lock(inference_mutex,std::try_to_lock);if(!lock.owns_lock()){reply(response,{{"error","다른 처리가 진행 중입니다. 잠시 후 다시 시도하세요."}},409);return;}
  if(stopping||available_kib()<2*1024*1024){reply(response,{{"error","Engine is unavailable; retry later"}},503);return;}
  struct BusyRecognition{std::atomic<size_t>& n;BusyRecognition(std::atomic<size_t>& v):n(v){++n;}~BusyRecognition(){--n;}}busy(manual_active);
  try{const auto result=pipeline.recognize_region(jobs/id,input,[&](){require(!stopping&&!stop_requested&&!request.is_connection_closed(),"Recognition stopped; retry later");});release_heap();reply(response,result);}
  catch(const translation_retry::VerificationFailure& e){release_heap();reply(response,{{"error",e.what()}},422);}
  catch(const std::invalid_argument& e){reply(response,{{"error",e.what()}},400);}
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/names/reading)",[&](const httplib::Request& request,httplib::Response& response){
  const std::string identifier=request.matches[1];if(!valid_id(identifier)||!fs::is_directory(jobs/identifier)){reply(response,{{"error","Not found"}},404);return;}JobLease job_lease(jobs,identifier);if(!job_lease){reply(response,{{"error","Job is being deleted; retry later"}},409);return;}if(!valid_id(identifier)||!fs::is_regular_file(jobs/identifier/"result.json")||!fs::is_regular_file(jobs/identifier/"original.png")){reply(response,{{"error","Not found"}},404);return;}
  json input;try{require(request.body.size()<1024,"Reading request is too large");input=json::parse(request.body);require(input.at("region").is_number_integer(),"Invalid region");require(!input.contains("preview")||input.at("preview").is_boolean(),"Invalid preview flag");}catch(const std::exception& error){reply(response,{{"error",error.what()}},400);return;}
  {std::lock_guard<std::mutex> state_lock(mutex);if(!active.empty()){reply(response,{{"error","Translation is running; retry after it finishes"}},409);return;}}
  std::unique_lock<std::mutex> inference_lock(inference_mutex,std::try_to_lock);if(!inference_lock.owns_lock()){reply(response,{{"error","Another engine task is running"}},409);return;}
  if(stopping||available_kib()<3*1024*1024){reply(response,{{"error","Engine is unavailable; retry later"}},503);return;}
  const auto result=pipeline.read_name(jobs/identifier,input.at("region"),input.value("preview",false));release_heap();reply(response,result);
 });
 server.Post(R"(/api/names/(correct|suggest))",[&](const httplib::Request& request,httplib::Response& response){
  if(request.body.size()>2*1024*1024){reply(response,{{"error","Name request is too large"}},413);return;}
  json input,dictionary;const std::string action=request.matches[1];
  try{input=json::parse(request.body);require(input.is_object(),"Invalid name request");if(action=="correct"){require(input.contains("result")&&input.at("result").is_object(),"Missing translation result");require(input.at("result").contains("regions")&&input.at("result").at("regions").is_array()&&input.at("result").at("regions").size()<=150,"Invalid regions");dictionary=checked_dictionary(input.at("dictionary"),input.at("result").value("target",std::string("Korean")));require(((dictionary.contains("entries")&&!dictionary.at("entries").empty())||dictionary.contains("interjections")),"Register character names first");}else{require(!name_string(input,"source").empty()&&!name_string(input,"translation").empty(),"Both names are required");}}
  catch(const std::exception& error){reply(response,{{"error",error.what()}},400);return;}
  {std::lock_guard<std::mutex> state_lock(mutex);if(!active.empty()){reply(response,{{"error","Translation is running; retry after it finishes"}},409);return;}}
  std::unique_lock<std::mutex> inference_lock(inference_mutex,std::try_to_lock);
  if(!inference_lock.owns_lock()){reply(response,{{"error","Another engine task is running; retry later"}},409);return;}
  if(stopping){reply(response,{{"error","Server stopping"}},503);return;}
  if(action=="correct")reply(response,pipeline.correct_names(input.at("result"),dictionary));
  else reply(response,pipeline.suggest_name(input.at("source"),input.at("translation")));
 });
 server.Post(R"(/api/language/(candidates|verify)|/api/jobs/([0-9a-f-]+)/(context-review|glossary))",[&](const httplib::Request& req,httplib::Response& res){
  if(req.body.size()>2*1024*1024){reply(res,{{"error","Language request is too large"}},413);return;}
  const std::string action=req.matches[1],id=req.matches[2];std::unique_ptr<JobLease> lease;
  json input,dictionary;
  try{
   input=json::parse(req.body);require(input.is_object(),"Invalid language request");
   require(!pipeline.uses_plamo(),"이 기능은 Gemma 번역 모델에서 사용할 수 있습니다.");
   if(!id.empty()){
    require(valid_id(id)&&fs::is_regular_file(jobs/id/"result.json"),"저장된 번역 작업을 찾지 못했습니다.");
    lease=std::make_unique<JobLease>(jobs,id);if(!*lease){reply(res,{{"error","페이지 작업을 사용 중입니다."}},409);return;}
    dictionary=checked_dictionary(input.value("dictionary",json::object()),"Korean");
   }
  }catch(const std::exception& error){reply(res,{{"error",error.what()}},400);return;}
  if(req.matches[3].str()=="context-review" && slots>1 && input.contains("parallel") && input["parallel"]==true){
   const int allowed=capacity();
   {
    // Submissions hold the same lock through job admission.
    std::lock_guard<std::mutex> upload_guard(upload_mutex);
    std::lock_guard<std::mutex> state_guard(mutex);
    if(stopping){reply(res,{{"error","Server stopping"}},503);return;}
    // A review uses the resident Gemma model and loads no page models.
    if(allowed==0||int(active.size()+reviews.size())>=slots||!reviews.insert(id).second){
     reply(res,{{"error","Gemma slots busy"}},429);return;
    }
    ++manual_active;
   }
   struct ReviewLease{
    std::mutex& mutex;
    std::set<std::string>& reviews;
    const std::string& id;
    std::atomic<size_t>& active;
    ~ReviewLease(){std::lock_guard<std::mutex> guard(mutex);reviews.erase(id);--active;}
   } busy{mutex,reviews,id,manual_active};
   reply(res,pipeline.context_review(jobs/id,input,dictionary));
   return;
  }
  {std::lock_guard<std::mutex> state_lock(mutex);if(!active.empty()){reply(res,{{"error","진행 중인 번역이 끝난 뒤 실행하세요."}},409);return;}}
  std::unique_lock<std::mutex> lock(inference_mutex,std::try_to_lock);
  if(!lock.owns_lock()){reply(res,{{"error","다른 처리를 완료한 뒤 실행하세요."}},409);return;}
  if(stopping){reply(res,{{"error","Server stopping"}},503);return;}
  struct BusyLanguage{std::atomic<size_t>& n;BusyLanguage(std::atomic<size_t>& value):n(value){++n;}~BusyLanguage(){--n;}}busy(manual_active);
  if(action=="candidates")reply(res,pipeline.glossary_candidates(input));
  else if(action=="verify")reply(res,pipeline.glossary_verify(input));
  else if(req.matches[3].str()=="glossary"){
   const auto folder=jobs/id;auto result=read_json(folder/"result.json");
   require(result.value("target",std::string{})=="Korean","한국어 번역 결과가 필요합니다.");
   if(fs::is_regular_file(folder/"presentation.json")){
    const auto view=read_json(folder/"presentation.json");
    if(view.contains("result")&&view.at("result").value("target",std::string{})=="Korean"&&view.at("result").contains("regions"))result=view.at("result");
   }
   json lines=json::array();std::set<std::pair<std::string,std::string>> seen;
   for(const auto& row:result.at("regions")){
    if(row.value("type",std::string{})!="text"||row.value("ocrTruncated",false)||row.value("ocrUnreliable",false)||row.value("translationVerificationFailed",false))continue;
    const auto text=row.value("text",std::string{}),translated=row.value("translation",std::string{});
    if(text.empty()||translated.empty()||text.size()>1200||translated.size()>1500||!seen.emplace(text,translated).second)continue;
    lines.push_back({{"id",std::to_string(lines.size())},{"text",text},{"translation",translated}});
   }
   const auto cache=folder/"glossary-entities.json";
   const json key={{"version",2},{"model",config.at("llm_model")},{"lines",lines}};
   if(fs::is_regular_file(cache)){
    const auto cached=json::parse(read_text(cache),nullptr,false);
    if(cached.is_object()&&cached.value("key",json::object())==key&&cached.contains("entries")&&cached.at("entries").is_array()){reply(res,cached.at("entries"));return;}
   }
   const auto entries=pipeline.glossary_entities(lines);
   atomic_json(cache,{{"key",key},{"entries",entries}});reply(res,entries);
  }
  else reply(res,pipeline.context_review(jobs/id,input,dictionary));
 });
 server.Post(R"(/api/jobs/([0-9a-f-]+)/context-apply)",[&](const httplib::Request& req,httplib::Response& res){
  const std::string id=req.matches[1];if(!valid_id(id)||!fs::is_regular_file(jobs/id/"result.json")){reply(res,{{"error","저장된 페이지가 없습니다."}},404);return;}
  if(req.body.size()>1024*1024){reply(res,{{"error","Language request is too large"}},413);return;}
  JobLease lease(jobs,id,true);if(!lease){reply(res,{{"error","페이지를 사용 중입니다. 잠시 후 다시 적용하세요."}},409);return;}
  try{
   const auto input=json::parse(req.body),base=read_json(jobs/id/"result.json");
   require(base.value("target",std::string{})=="Korean","한국어 페이지에서 실행하세요.");
   const auto file=jobs/id/"presentation.json";
   auto view=fs::exists(file)?read_json(file):json{{"result",base}};
   if(view.at("result").contains("displayGeometry")){
    if(!view.contains("bubbles"))view["bubbles"]=std::move(view["result"]["displayGeometry"]);
    view["result"].erase("displayGeometry");
   }
   auto outcome=context_translation::apply(base,view.at("result"),input.at("changes"));
   if(outcome.at("applied").get<int>()>0)atomic_json(file,view);
   outcome["result"]=view.at("result");reply(res,outcome);
  }catch(const std::exception& error){reply(res,{{"error",error.what()}},400);}
 });
 server.Get("/api/ping",[&](const httplib::Request&,httplib::Response&res){reply(res,{{"ok",true},{"version","0.7.21-native"},{"manualDraftVersion",1},{"dialectMapping",!pipeline.uses_plamo()},{"automaticDialect",!pipeline.uses_plamo()},{"contextReview",!pipeline.uses_plamo()}});});
 server.Post("/api/shutdown",[&](const httplib::Request&,httplib::Response&res){reply(res,{{"ok",true}});stop_requested=1;});
 std::signal(SIGINT,request_stop);std::signal(SIGTERM,request_stop);
#ifdef _WIN32
 SetConsoleCtrlHandler(console_stop,TRUE);
#endif
 auto job_failed=[&](const std::string& id,const std::exception& error){
  const auto message=std::string(error.what()).substr(0,1500);
  {
   std::lock_guard<std::mutex> lock(mutex);
   if(terminal_errors.size()>=200)terminal_errors.erase(terminal_errors.begin());
   terminal_errors[id]=message;
  }
  try{atomic_json(jobs/id/"status.json",{{"status","error"},{"error",message}});}
  catch(const std::exception& save_error){std::cerr<<id<<" status save failed "<<save_error.what()<<std::endl;}
  std::cerr<<id<<" error "<<message<<std::endl;
 };
 std::thread worker([&](){for(;;){std::pair<std::string,std::string> next;{std::unique_lock<std::mutex> lock(mutex);cv.wait(lock,[&]{return stopping||!queue.empty();});if(stopping&&queue.empty())break;next=queue.front();queue.pop_front();}auto folder=jobs/next.first;try{require(!stopping,"Server stopping; retry this page");require(available_kib()>=3*1024*1024,"Insufficient available memory; retry later");auto progress=[&](std::string phase){require(!stopping,"Server stopping; retry this page");atomic_json(folder/"status.json",{{"status",phase}});std::cerr<<next.first<<' '<<phase<<std::endl;};json result;{std::lock_guard<std::mutex> inference_lock(inference_mutex);const auto request=read_json(folder/"request.json");
 const auto dictionary=checked_dictionary(request.value("dictionary",json::object()),next.second);
 result=pipeline.process(folder,next.second,progress,dictionary,request.value("contextFonts",false),request.value("contextReview",false));
 discard_light_crops(folder,request);
 if(dictionary.contains("entries")&&result.value("nameWarnings",json::array()).empty())result["nameDictionary"]={{"id",dictionary.value("id",std::string{})},{"revision",dictionary.value("revision",std::string{})}};}result["maxRssMiB"]=peak_rss_mib();atomic_json(folder/"result.json",result);atomic_json(folder/"status.json",{{"status","done"}});std::cerr<<next.first<<" done "<<result["timings"]<<std::endl;}catch(const std::exception&e){job_failed(next.first,e);}release_heap();{std::lock_guard<std::mutex> lock(mutex);active.erase(next.first);job_leases.erase(next.first);}cleanup();}});
 std::vector<std::thread> page_workers;
#ifdef __linux__
 for(int i=0;i<slots;++i)page_workers.emplace_back([&](){
  for(;;){
   std::string id;
   {std::unique_lock<std::mutex> lock(mutex);cv.wait(lock,[&]{return stopping||!parallel_queue.empty();});
    if(parallel_queue.empty())return;
    id=parallel_queue.front();parallel_queue.pop_front();}
   auto folder=jobs/id;
   try {
    require(!stopping,"Server stopping");const auto parent=getpid();auto pid=fork();
    if(pid==0){prctl(PR_SET_PDEATHSIG,SIGKILL);if(getppid()!=parent)_exit(1);execl("/proc/self/exe","manga-translator-server","--parallel-page",root.c_str(),id.c_str(),(char*)nullptr);_exit(1);}
    require(pid>0,"Cannot start page worker");int status=0;pid_t waited;
    do{waited=waitpid(pid,&status,0);}while(waited<0&&errno==EINTR);
    require(waited==pid&&WIFEXITED(status)&&WEXITSTATUS(status)==0,"Page worker failed; see vision log");
    atomic_json(folder/"status.json",{{"status","done"}});
   }catch(const std::exception& e){job_failed(id,e);}
   std::lock_guard<std::mutex> lock(mutex);active.erase(id);job_leases.erase(id);
  }
 });
#endif
 std::thread signal_thread([&](){while(!stopping&&!stop_requested)std::this_thread::sleep_for(std::chrono::milliseconds(100));if(stop_requested){stopping=true;cv.notify_all();server.stop();}});std::cout<<"Manga native API listening on "<<listen_host<<":"<<port<<std::endl;bool ok=server.listen(listen_host,port);stopping=true;cv.notify_all();worker.join();for(auto& thread:page_workers)thread.join();signal_thread.join();require(ok,"HTTP listen failed");return 0;
 }catch(const std::exception&e){std::cerr<<"ERROR "<<e.what()<<std::endl;return 1;}}

#ifdef _WIN32
int wmain(int argc,wchar_t**argv){std::vector<std::string> args;for(int i=0;i<argc;++i){int n=WideCharToMultiByte(CP_UTF8,0,argv[i],-1,nullptr,0,nullptr,nullptr);std::string s(n,'\0');WideCharToMultiByte(CP_UTF8,0,argv[i],-1,s.data(),n,nullptr,nullptr);s.resize(n-1);args.push_back(std::move(s));}std::vector<char*> pointers;for(auto& s:args)pointers.push_back(s.data());return run(argc,pointers.data());}
#else
int main(int argc,char**argv){return run(argc,argv);}
#endif
