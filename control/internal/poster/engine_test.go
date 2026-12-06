package poster

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

const coverTestRegions = `{"regions":[
	{"role":"title","source":"図書館の魔女","translation":"원래 번역","box":[100,50,900,300],"layout":"curved","curve":[[100,300],[500,230],[900,300]],"rotation":-8.5,"ink":"#F2E9D2","outline":"402010","glow":"#abcdef","font":"brush"},
	{"role":"body","source":"おかえり！\n今日はいい天気だね。","translation":"어서 와!\n오늘은 날씨가 좋네.","box":[320,400,700,900],"layout":"vertical","curve":[],"rotation":0,"ink":"black","outline":"","glow":"","font":"rounded"},
	{"role":"subtitle","source":"VOL. 2","translation":"VOL. 2","box":[100,310,320,360],"layout":"horizontal"},
	{"role":"credit","source":"作者","translation":"작가","box":[800,950,1200,1000],"layout":"horizontal"}]}`

func TestCoverParsedStyleAndFullPageCoordinates(t *testing.T) {
	bounds := image.Rect(20, 30, 620, 830)
	regions, err := parseCoverRegions(coverTestRegions, bounds, "poster")
	if err != nil || len(regions) != 3 {
		t.Fatalf("regions = %#v, error = %v", regions, err)
	}
	title, body, subtitle := regions[0], regions[1], regions[2]
	if title.ID != "region-1" || title.Translation != "" || title.Role != "title" || title.Enabled ||
		title.Box != [4]int{80, 70, 560, 270} || !slices.Equal(title.Curve, [][2]int{{80, 270}, {320, 214}, {560, 270}}) ||
		title.Source != "図書館の魔女" || title.Rotation != -8.5 || title.Layout != "curve" || title.Ink != "#f2e9d2" ||
		title.Outline != "#402010" || title.Glow != "#abcdef" || title.Font != "anjunggeun" {
		t.Fatalf("title = %+v", title)
	}
	if body.Role != "copy" || body.Source != "おかえり！\n今日はいい天気だね。" || body.Translation != "" ||
		body.Layout != "vertical" || body.Ink != "" || body.Enabled || subtitle.Source != "VOL. 2" || subtitle.Enabled {
		t.Fatalf("body = %+v, subtitle = %+v", body, subtitle)
	}
	only, err := parseCoverRegions(coverTestRegions, bounds, "title")
	if err != nil || len(only) != 1 || only[0].Source != "図書館の魔女" {
		t.Fatalf("title scope = %+v, error = %v", only, err)
	}
	withSubtitle, err := parseCoverRegions(coverTestRegions, bounds, "subtitle")
	if err != nil || len(withSubtitle) != 2 || withSubtitle[1].Role != "subtitle" {
		t.Fatalf("subtitle scope = %+v, error = %v", withSubtitle, err)
	}
	if empty, err := parseCoverRegions(`{"regions":[]}`, bounds, "poster"); err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("empty image = %#v, error = %v", empty, err)
	}
	if _, err := parseCoverRegions(`{"regions":null}`, bounds, "poster"); err == nil {
		t.Fatal("null regions accepted")
	}
}

func TestCoverStateTracksOptionalInstall(t *testing.T) {
	root, passed := coverTestInstall(t, false)
	engine := NewEngine(root, passed, "CUDA0")
	if state := engine.State(); !state.Available || state.Turbo || state.Message == "" {
		t.Fatalf("analysis only state = %+v", state)
	}
	installTestTurbo(t, root, passed)
	if state := engine.State(); !state.Available || !state.Turbo || state.Message != "" {
		t.Fatalf("installed state = %+v", state)
	}
	if state := NewEngine(root, passed, "vulkan0").State(); !state.Available || state.Turbo {
		t.Fatalf("Vulkan state = %+v", state)
	}
	override := filepath.Join(root, "runtime", "cover", coverExecutable("llama-server"))
	linkCoverTestBinary(t, passed, override)
	if got := NewEngine(root, filepath.Join(root, "missing"), "cpu").assets().llama; got != override {
		t.Fatalf("runtime override = %q", got)
	}
	vision := filepath.Join(root, "runtime", "cover", "vision")
	if err := os.Mkdir(vision, 0700); err != nil {
		t.Fatal(err)
	}
	visionOverride := filepath.Join(vision, coverExecutable("llama-server"))
	linkCoverTestBinary(t, passed, visionOverride)
	if got := engine.assets().llama; got != visionOverride {
		t.Fatalf("vision-specific runtime override = %q", got)
	}
	if err := os.Remove(visionOverride); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(override); err != nil {
		t.Fatal(err)
	}
	if got := engine.assets().llama; got != passed {
		t.Fatalf("bundled runtime fallback = %q", got)
	}
}

func TestCoverAnalyzeOwnsAndReapsLoopbackServer(t *testing.T) {
	root, binary := coverTestInstall(t, false)
	address := filepath.Join(root, "address")
	t.Setenv("MANGA_COVER_TEST_ADDRESS", address)
	t.Setenv("LLAMA_ARG_HOST", "0.0.0.0")
	engine := NewEngine(root, binary, "cpu")
	img := image.NewRGBA(image.Rect(0, 0, 600, 300))
	for _, cancelDuringRequest := range []bool{false, true} {
		t.Run(fmt.Sprintf("cancel=%t", cancelDuringRequest), func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			var phases []string
			regions, err := engine.Analyze(ctx, img, "poster", "도서관의 마녀", func(step Step) {
				phases = append(phases, step.Phase)
				if cancelDuringRequest && step.Phase == "working" {
					cancel()
				}
			})
			if cancelDuringRequest && !errors.Is(err, context.Canceled) {
				t.Fatalf("cancellation = %v", err)
			}
			if !cancelDuringRequest && (err != nil || len(regions) != 3 ||
				regions[0].Source != "図書館の魔女" || regions[0].Translation != "도서관의 마녀" || regions[1].Source != "おかえり！\n今日はいい天気だね。" ||
				regions[2].Source != "VOL. 2") {
				t.Fatalf("regions = %+v, error = %v", regions, err)
			}
			want := []string{"starting", "loading", "working", "working", "working", "unloading", "released"}
			if cancelDuringRequest {
				want = []string{"starting", "loading", "working", "unloading", "released"}
			}
			if !slices.Equal(phases, want) {
				t.Fatalf("phases = %v, want %v", phases, want)
			}
			raw, err := os.ReadFile(address)
			if err != nil {
				t.Fatal(err)
			}
			if conn, err := net.DialTimeout("tcp4", string(raw), time.Second); err == nil {
				conn.Close()
				t.Fatal("analysis returned with its server still accepting connections")
			}
			assertCoverTempClean(t, root)
		})
	}
}

func TestCoverTitleCropAndUntranslatedRegionReview(t *testing.T) {
	root, binary := coverTestInstall(t, false)
	t.Setenv("MANGA_COVER_TEST_ADDRESS", filepath.Join(root, "vision-address"))
	t.Setenv("MANGA_COVER_TEST_SOUP", "1")
	engine := NewEngine(root, binary, "cpu")
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	img := image.NewRGBA(image.Rect(0, 0, 640, 900))
	regions, err := engine.Analyze(ctx, img, "poster", "", nil)
	if err != nil || len(regions) != 3 {
		t.Fatalf("regions = %+v, error = %v", regions, err)
	}
	if r := regions[0]; r.Source != "スープの森" || r.Translation != "수프의 숲" || !r.Enabled {
		t.Fatalf("title crop or Korean translation failed: %+v", r)
	}
	if r := regions[1]; r.Translation != "어서 와!" || !r.Enabled {
		t.Fatalf("Korean retry failed: %+v", r)
	}
	if r := regions[2]; r.Source != "VOL. 2" || r.Translation != "" || r.Enabled {
		t.Fatalf("non-Korean translation escaped review: %+v", r)
	}
}

func TestCoverNativeTranslationProbe(t *testing.T) {
	modelRoot, binary := os.Getenv("MANGA_POSTER_PROBE_ROOT"), os.Getenv("MANGA_POSTER_PROBE_LLAMA")
	if modelRoot == "" || binary == "" {
		t.Skip("set MANGA_POSTER_PROBE_ROOT and MANGA_POSTER_PROBE_LLAMA for an isolated CPU probe")
	}
	engine := NewEngine(modelRoot, binary, "cpu")
	assets := engine.assets()
	assets.llama = binary // Probe the explicit CPU runtime even if the project has a CUDA override.
	input, err := os.Open(os.Getenv("MANGA_POSTER_PROBE_IMAGE"))
	if err != nil {
		t.Fatal(err)
	}
	img, _, err := image.Decode(input)
	input.Close()
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(os.Getenv("MANGA_POSTER_PROBE_REGIONS"))
	if err != nil {
		t.Fatal(err)
	}
	var regions []Region
	if err := json.Unmarshal(data, &regions); err != nil || len(regions) == 0 {
		t.Fatalf("probe regions: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Minute)
	defer cancel()
	if os.Getenv("MANGA_POSTER_PROBE_TITLE_ONLY") == "1" {
		err := engine.withCoverVision(ctx, assets, nil, func(session coverVisionSession) error {
			title := coverTranslationInput{ID: "region-1", Role: "title", Source: "スープの森"}
			reply := requestCoverTitleTranslation(session, title)
			if reply != "수프의 숲" && reply != "스프의 숲" {
				return fmt.Errorf("translated title = %q", reply)
			}
			t.Logf("%q → %q", title.Source, reply)
			return nil
		})
		if err != nil {
			t.Fatal(err)
		}
		return
	}
	if err := engine.withCoverVision(ctx, assets, func(step Step) { t.Log(step.Action) }, func(session coverVisionSession) error {
		return translateCoverRegions(session, img, regions, "")
	}); err != nil {
		t.Fatal(err)
	}
	var enabled int
	for _, region := range regions {
		t.Logf("%s %q → %q (enabled=%t)", region.ID, region.Source, region.Translation, region.Enabled)
		if region.Enabled {
			enabled++
			if !isCoverKorean(region.Translation) {
				t.Errorf("enabled non-Korean translation %q", region.Translation)
			}
		}
	}
	if enabled == 0 {
		t.Error("native Qwen returned no usable Korean translations")
	}
}

func TestCoverGenerateNativeAlphaAndVRAM(t *testing.T) {
	root, binary := coverTestInstall(t, true)
	t.Setenv("MANGA_COVER_TEST_ADDRESS", filepath.Join(root, "vision-address"))
	t.Setenv("MANGA_COVER_TEST_SD_ADDRESS", filepath.Join(root, "sd-address"))
	t.Setenv("MANGA_COVER_TEST_DEVICE", "cuda1")
	t.Setenv("MANGA_COVER_TEST_READBACK", "수프의\n숲")
	engine := NewEngine(root, binary, "CUDA1")
	img := image.NewRGBA(image.Rect(0, 0, 400, 180))
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	var steps []Step
	logo, err := engine.Generate(ctx, img, img, "수프의 숲", func(step Step) { steps = append(steps, step) })
	if err != nil {
		t.Fatal(err)
	}
	if logo.Bounds() != image.Rect(0, 0, 6, 4) || color.NRGBAModel.Convert(logo.At(0, 0)).(color.NRGBA).A != 0 ||
		color.NRGBAModel.Convert(logo.At(1, 1)).(color.NRGBA).A != 255 {
		t.Fatalf("generated logo did not preserve visible ink and transparent margins")
	}
	if !slices.Contains(steps, Step{Model: coverTurboModel, Phase: "vram", Action: "CUDA1 총 VRAM 12281 MiB"}) ||
		steps[len(steps)-1].Phase != "released" || steps[len(steps)-1].Model != coverVisionModel {
		t.Fatalf("steps = %+v", steps)
	}
	turboReleased := slices.IndexFunc(steps, func(step Step) bool { return step.Model == coverTurboModel && step.Phase == "released" })
	visionLoading := slices.IndexFunc(steps, func(step Step) bool { return step.Model == coverVisionModel && step.Phase == "loading" })
	if turboReleased < 0 || visionLoading <= turboReleased {
		t.Fatalf("vision readback did not wait until release: %+v", steps)
	}

	t.Setenv("MANGA_COVER_TEST_READBACK", "수프의 슢")
	if rejected, err := engine.Generate(ctx, img, img, "수프의 숲", nil); rejected != nil || err == nil || !strings.Contains(err.Error(), "철자 불일치") {
		t.Fatalf("wrong Hangul glyph accepted: logo = %v, error = %v", rejected, err)
	}

	t.Setenv("MANGA_COVER_TEST_OPAQUE", "1")
	if _, err := engine.Generate(ctx, img, img, "수프의 숲", nil); err == nil || !strings.Contains(err.Error(), "투명 배경") {
		t.Fatal("opaque generation accepted as a transparent logo")
	}
	assertCoverTempClean(t, root)
}

func assertCoverTempClean(t *testing.T, root string) {
	t.Helper()
	dir := filepath.Join(root, "data", "cover-temp")
	info, err := os.Stat(dir)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0700 {
		t.Fatalf("cover temp permissions = %o", info.Mode().Perm())
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 0 {
		t.Fatalf("cover temp was not cleaned: %v, %v", entries, err)
	}
}

func coverTestInstall(t *testing.T, turbo bool) (string, string) {
	t.Helper()
	root := t.TempDir()
	models := filepath.Join(root, "models", "cover")
	for _, path := range []string{models, filepath.Join(root, "runtime", "cover")} {
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{coverTextFile, coverVisionFile} {
		if err := os.WriteFile(filepath.Join(models, file), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("MANGA_COVER_TEST_NATIVE", "1")
	if turbo {
		installTestTurbo(t, root, binary)
	}
	return root, binary
}

func installTestTurbo(t *testing.T, root, binary string) {
	t.Helper()
	for _, file := range []string{coverTurboFile, coverVAEFile} {
		if err := os.WriteFile(filepath.Join(root, "models", "cover", file), []byte("test"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	linkCoverTestBinary(t, binary, filepath.Join(root, "runtime", "cover", coverExecutable("sd-cli")))
}

func linkCoverTestBinary(t *testing.T, source, dest string) {
	t.Helper()
	// Windows denies deletion of a hardlink to the running test executable.
	if runtime.GOOS != "windows" {
		if err := os.Link(source, dest); err == nil {
			return
		}
	}
	data, err := os.ReadFile(source)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, data, 0700); err != nil {
		t.Fatal(err)
	}
}

// Re-exec the test binary with the production command line to exercise native
// process ownership, API authentication, cancellation and PNG handling.
func init() {
	if os.Getenv("MANGA_COVER_TEST_NATIVE") != "1" || len(os.Args) < 2 {
		return
	}
	var err error
	switch os.Args[1] {
	case "--model":
		err = coverTestLlama(os.Args[1:])
	case "--diffusion-model":
		err = coverTestSD(os.Args[1:])
	default:
		return
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	os.Exit(0)
}

func coverTestArg(args []string, name string) string {
	i := slices.Index(args, name)
	if i < 0 || i+1 == len(args) {
		return ""
	}
	return args[i+1]
}

func coverTestLlama(args []string) error {
	device := os.Getenv("MANGA_COVER_TEST_DEVICE")
	if device == "" {
		device = "none"
	}
	if coverTestArg(args, "--host") != "127.0.0.1" || coverTestArg(args, "--device") != device ||
		os.Getenv("LLAMA_ARG_HOST") != "" || !slices.Contains(args, "--offline") {
		return errors.New("unsafe or incorrect llama-server arguments")
	}
	addr := "127.0.0.1:" + coverTestArg(args, "--port")
	key, err := os.ReadFile(coverTestArg(args, "--api-key-file"))
	if err != nil {
		return err
	}
	alias := coverTestArg(args, "--alias")
	if !strings.HasPrefix(alias, "cover-") || len(strings.TrimSpace(string(key))) < 20 {
		return errors.New("missing private worker identity")
	}
	mux := http.NewServeMux()
	batchCount := 0
	mux.HandleFunc("/health", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, `{"status":"ok"}`)
	})
	mux.HandleFunc("/v1/models", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+strings.TrimSpace(string(key)) {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		fmt.Fprintf(w, `{"data":[{"id":%q}]}`, alias)
	})
	mux.HandleFunc("/v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+strings.TrimSpace(string(key)) {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		var payload map[string]json.RawMessage
		if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&payload) != nil ||
			string(payload["model"]) != fmt.Sprintf("%q", alias) ||
			!strings.Contains(string(payload["response_format"]), "json_schema") {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		prompt := string(payload["messages"])
		if strings.Contains(string(payload["response_format"]), "cover_korean_title") {
			if strings.Contains(prompt, "data:image") || !strings.Contains(prompt, "スープの森") || !strings.Contains(prompt, "빵의 숲") {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, `{"id":"region-1","translation":"수프의 숲"}`)
			return
		}
		if strings.Contains(string(payload["response_format"]), "cover_korean_translations") {
			if strings.Contains(prompt, "data:image") || !strings.Contains(prompt, "별의 정원") {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			batchCount++
			items := `{"items":[{"id":"region-2","translation":"Welcome back"},{"id":"region-3","translation":"VOL. 2"}]}`
			if batchCount > 1 {
				items = `{"items":[{"id":"region-2","translation":"어서 와!"},{"id":"region-3","translation":"제2권 Vol."}]}`
			} else if strings.Contains(prompt, "スープの森") {
				items = `{"items":[{"id":"region-1","translation":"수프의 숲"},{"id":"region-2","translation":"Welcome back"},{"id":"region-3","translation":"VOL. 2"}]}`
			}
			fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, items)
			return
		}
		if !strings.Contains(prompt, "data:image/jpeg;base64,") {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if strings.Contains(string(payload["response_format"]), "cover_logo_readback") {
			if strings.Contains(prompt, "수프") || !strings.Contains(prompt, "final consonant") {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			addr, err := os.ReadFile(os.Getenv("MANGA_COVER_TEST_SD_ADDRESS"))
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if conn, err := net.DialTimeout("tcp4", string(addr), time.Second); err == nil {
				conn.Close()
				w.WriteHeader(http.StatusConflict)
				return
			}
			content, _ := json.Marshal(map[string]string{"text": os.Getenv("MANGA_COVER_TEST_READBACK")})
			fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, string(content))
			return
		}
		if strings.Contains(string(payload["response_format"]), "cover_title_source") {
			fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, `{"text":"スープの森"}`)
			return
		}
		if os.Getenv("MANGA_COVER_TEST_SOUP") == "1" {
			fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, strings.Replace(coverTestRegions, "図書館の魔女", "ブーブの森", 1))
			return
		}
		if !strings.Contains(prompt, "도서관의 마녀") || !strings.Contains(prompt, "Do not insert spaces between Japanese characters") {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		fmt.Fprintf(w, `{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, coverTestRegions)
	})
	listener, err := net.Listen("tcp4", addr)
	if err != nil {
		return err
	}
	if err := os.WriteFile(os.Getenv("MANGA_COVER_TEST_ADDRESS"), []byte(addr), 0600); err != nil {
		return err
	}
	return http.Serve(listener, mux)
}

func coverTestSD(args []string) error {
	want := map[string]string{
		"--backend": "cuda1", "--params-backend": "cuda1", "--auto-fit": "off", "--steps": "8",
		"--sigmas": "qwen-image-2.1-turbo", "--sampling-method": "euler", "--cfg-scale": "1.0",
	}
	for key, value := range want {
		if coverTestArg(args, key) != value {
			return fmt.Errorf("native argument %s = %q", key, coverTestArg(args, key))
		}
	}
	references := 0
	for i, arg := range args {
		if arg == "-r" && i+1 < len(args) {
			if _, err := os.Stat(args[i+1]); err != nil {
				return err
			}
			references++
		}
	}
	if references != 2 || !strings.Contains(coverTestArg(args, "-p"), "수프의 숲") {
		return errors.New("missing generation references or title")
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer listener.Close()
	if err := os.WriteFile(os.Getenv("MANGA_COVER_TEST_SD_ADDRESS"), []byte(listener.Addr().String()), 0600); err != nil {
		return err
	}
	fmt.Println("Device 0: Unselected, VRAM: 8192 MiB")
	fmt.Println("Device 1: RTX 4070 SUPER, compute capability 8.9, VMM: yes, VRAM: 12281 MiB")
	fmt.Println("loading 1/2 tensors from " + coverVAEFile)
	fmt.Println("loading 1/2 tensors from " + coverTurboFile)
	fmt.Println("sample completed")
	fmt.Println("loading 1/2 tensors from " + coverVAEFile)
	img := image.NewNRGBA(image.Rect(0, 0, 10, 7))
	for y := range 7 {
		for x := range 10 {
			if os.Getenv("MANGA_COVER_TEST_OPAQUE") == "1" || image.Pt(x, y).In(image.Rect(2, 2, 6, 4)) {
				img.SetNRGBA(x, y, color.NRGBA{R: 192, A: 255})
			} else {
				img.SetNRGBA(x, y, color.NRGBA{A: 12})
			}
		}
	}
	f, err := os.Create(coverTestArg(args, "-o"))
	if err != nil {
		return err
	}
	fmt.Println("1/1 images saved")
	// sd-cli can still be alive after it announces output.
	time.Sleep(150 * time.Millisecond)
	return errors.Join(png.Encode(f, img), f.Close())
}
