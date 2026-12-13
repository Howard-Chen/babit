# 把置物櫃（node／記憶體版，src/server.js）部署到 Google Cloud Run，台灣機房 asia-east1：
#   py cloud/ota-locker/deploy_cloudrun.py
# 代碼從 dev/ota.env 的 BABIT_OTA_CODE 讀（讀法跟 station/ota.js 的 parseEnvFile 一樣），寫成暫存的設定檔交給 gcloud、
# 用完就刪：不印在畫面上，也不出現在指令列。上傳的檔案只有 .gcloudignore 放行的那幾個（.dev.vars 不會傳上去）。
# 只開一台（--max-instances 1）：櫃子放在那一台的記憶體裡，見 src/server.js 開頭。沒人用的時候縮到 0 台，不收費。
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
PROJECT = os.environ.get("BABIT_GCP_PROJECT", "babit-cloud")
REGION = "asia-east1"
SERVICE = "babit-ota-locker"


def find_gcloud():
    found = shutil.which("gcloud") or shutil.which("gcloud.cmd")
    if found:
        return found
    cand = pathlib.Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Cloud SDK" / "google-cloud-sdk" / "bin" / "gcloud.cmd"
    if cand.exists():
        return str(cand)
    sys.exit("找不到 gcloud：先裝 Google Cloud CLI 並登入")


def read_code():
    env_file = ROOT / "dev" / "ota.env"
    if not env_file.exists():
        sys.exit("找不到 dev/ota.env（裡面要有 BABIT_OTA_CODE）")
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key.strip() != "BABIT_OTA_CODE":
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] in "\"'" and value[-1] == value[0]:
            value = value[1:-1]
        if value:
            return value
    sys.exit("dev/ota.env 裡沒有 BABIT_OTA_CODE")


def main():
    gcloud = find_gcloud()
    code = read_code()
    fd, env_path = tempfile.mkstemp(prefix="babit-locker-", suffix=".yaml")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("OTA_CODE: " + json.dumps(code) + "\n")
            f.write('OTA_TTL_SEC: "600"\n')
        args = [gcloud, "run", "deploy", SERVICE, "--source", str(HERE), "--project", PROJECT, "--region", REGION,
                "--allow-unauthenticated", "--max-instances", "1", "--min-instances", "0", "--concurrency", "250",
                "--cpu", "1", "--memory", "512Mi", "--timeout", "60", "--env-vars-file", env_path, "--quiet"]
        print("部署 " + SERVICE + " 到 " + PROJECT + "／" + REGION + " …（第一次要建映像，約幾分鐘）", flush=True)
        rc = subprocess.run(args).returncode
    finally:
        try:
            os.remove(env_path)
        except OSError:
            pass
    if rc != 0:
        sys.exit("部署失敗（gcloud 結束碼 %d）" % rc)
    url = subprocess.run([gcloud, "run", "services", "describe", SERVICE, "--project", PROJECT, "--region", REGION,
                          "--format", "value(status.url)"], capture_output=True, text=True).stdout.strip()
    print("部署好了：" + url)


if __name__ == "__main__":
    main()
