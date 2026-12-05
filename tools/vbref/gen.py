"""
Windows 版の採点処理（vbref）に乱数で作ったコメントの並びを流し、期待値を cases/ に書き出す。
使い方: python3 gen.py <シナリオ数> <曲の XML または LRC> [...]
書き出した場所を VBREF_DIR に指定して npm test を実行すると、Web 版と突き合わせる。
"""
import json, random, subprocess, sys, os
S = os.path.dirname(os.path.abspath(__file__))
songs = sys.argv[2:]
os.makedirs(f"{S}/cases", exist_ok=True)
KATA = str.maketrans({chr(h): chr(h+0x60) for h in range(0x3041, 0x3097)})
def run(path, scen=None):
    args = ["dotnet", f"{S}/bin/Debug/net8.0/vbref.dll", path]
    if scen is not None:
        open(f"{S}/scen.txt","w").write("\n".join(scen)+"\n"); args.append(f"{S}/scen.txt")
    return json.loads(subprocess.run(args, capture_output=True, text=True, check=True).stdout)
n = 0
for song in songs:
    base = run(song)
    lines = base["Lines"]
    if not base["ok"]:
        n += 1
        json.dump({"lyricsPath": os.path.abspath(song), "scenario": [], "expected": base}, open(f"{S}/cases/case{n:03d}.json", "w"), ensure_ascii=False)
        continue
    for seed in range(int(sys.argv[1])):
        r = random.Random(seed * 7919 + n)
        users = [("u%d" % i, r.choice([0, 0, 1, 3])) for i in range(1, 7)]
        scen = []
        for u, s in users[:3]:
            scen.append(f"c {u} {s} " + r.choice(["@たろう", "＠花子 [e]", "@Bob［ｅ］", "@" + "長" * 20, "@ name\twith tab", "@x [zz]"]))
        for game in range(r.choice([1, 2])):
            scen.append("play")
            shown = 0
            for step in range(r.randint(10, 40)):
                if shown < len(lines) and r.random() < 0.35:
                    shown = min(len(lines), shown + r.randint(1, 3)); scen.append(f"show {shown}")
                u, s = r.choice(users)
                if shown == 0 or r.random() < 0.1:
                    text = r.choice(["■コメント", "/disconnect", "@改名", "wwww", "8888", "", "＠new [e]"])
                else:
                    li = r.randrange(max(0, shown - 2), shown)
                    l = lines[li]
                    if not l["Words"]:
                        text = "空"
                    else:
                        wi = r.randrange(len(l["Words"]))
                        parts = []
                        for k in range(r.randint(1, 3)):
                            if wi + k >= len(l["Words"]): break
                            m = r.random()
                            w = l["Words"][wi + k]; y = l["Yomi"][wi + k]
                            if m < 0.4: parts.append(w)
                            elif m < 0.6: parts.append(y)
                            elif m < 0.7: parts.append(y.translate(KATA))
                            elif m < 0.8: parts.append(w.lower())
                            elif m < 0.9: parts.append(y[:max(1, len(y) - 1)] + "x")
                            else: parts.append(w + "!?")
                        text = r.choice(["", " ", "　"]).join(parts)
                        if r.random() < 0.15: text = "■" + text
                scen.append(f"c {u} {s} {text}")
            scen.append("stop")
        exp = run(song, scen)
        n += 1
        json.dump({"lyricsPath": os.path.abspath(song), "scenario": scen, "expected": exp}, open(f"{S}/cases/case{n:03d}.json", "w"), ensure_ascii=False)
print("cases", n)
