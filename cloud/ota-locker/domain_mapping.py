# 把自己的網域（ota.bato.tw）接到 Cloud Run 的置物櫃，或看接好了沒：
#   py cloud/ota-locker/domain_mapping.py create     建立對應（網域要先在 Search Console 驗證過擁有權）
#   py cloud/ota-locker/domain_mapping.py status     看狀態與要加的 DNS 記錄
# gcloud 的 `beta run domain-mappings` 要另外裝 beta 元件（147 上裝不起來），這裡直接呼叫同一支 Cloud Run 的 API。
# 登入用 gcloud 現有的登入（gcloud auth print-access-token），權杖只放在記憶體、不印出來。
import json
import os
import pathlib
import shutil
import subprocess
import sys
import urllib.error
import urllib.request

PROJECT = os.environ.get("BABIT_GCP_PROJECT", "babit-cloud")
REGION = "asia-east1"
SERVICE = "babit-ota-locker"
DOMAIN = os.environ.get("BABIT_OTA_DOMAIN", "ota.bato.tw")
BASE = "https://%s-run.googleapis.com/apis/domains.cloudrun.com/v1/namespaces/%s/domainmappings" % (REGION, PROJECT)


def find_gcloud():
    found = shutil.which("gcloud") or shutil.which("gcloud.cmd")
    if found:
        return found
    cand = pathlib.Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Cloud SDK" / "google-cloud-sdk" / "bin" / "gcloud.cmd"
    if cand.exists():
        return str(cand)
    sys.exit("找不到 gcloud：先裝 Google Cloud CLI 並登入")


def call(method, url, body=None):
    token = subprocess.run([find_gcloud(), "auth", "print-access-token"], capture_output=True, text=True).stdout.strip()
    if not token:
        sys.exit("拿不到登入權杖：先跑 gcloud auth login")
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            return res.status, json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        text = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(text)
        except ValueError:
            return e.code, {"error": {"message": text[:500]}}


def show(obj):
    status = obj.get("status") or {}
    for c in status.get("conditions") or []:
        print("  %-22s %-8s %s" % (c.get("type"), c.get("status"), c.get("message") or ""))
    for r in status.get("resourceRecords") or []:
        print("  DNS 要有：%s  %s  →  %s" % (r.get("type"), r.get("name") or "@", r.get("rrdata")))
    if not status:
        print("  （還沒有狀態）")


def main():
    what = sys.argv[1] if len(sys.argv) > 1 else "status"
    if what == "create":
        body = {"apiVersion": "domains.cloudrun.com/v1", "kind": "DomainMapping",
                "metadata": {"name": DOMAIN, "namespace": PROJECT},
                "spec": {"routeName": SERVICE, "certificateMode": "AUTOMATIC"}}
        code, obj = call("POST", BASE, body)
        print("建立 %s → %s：HTTP %d" % (DOMAIN, SERVICE, code))
        if code >= 400:
            print("  " + str((obj.get("error") or {}).get("message") or obj)[:600])
            sys.exit(1)
        show(obj)
    elif what == "status":
        code, obj = call("GET", BASE + "/" + DOMAIN)
        print("%s：HTTP %d" % (DOMAIN, code))
        if code >= 400:
            print("  " + str((obj.get("error") or {}).get("message") or obj)[:600])
            sys.exit(1)
        show(obj)
    else:
        sys.exit("用法：domain_mapping.py create｜status")


if __name__ == "__main__":
    main()
