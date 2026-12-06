# vbref：Windows 版との突き合わせ用ハーネス

Windows 版（jz5/namatyping）の歌詞の読み込み・名前登録・採点・ランキングのコードを、そのまま .NET で動かすためのものです。
`ExtensionModule.vb`・`Lyrics.vb`・`LyricLine.vb`・`ScoringResult.vb`・`User.vb` は Windows 版からの写し、
`MainViewModel.vb` は Windows 版の該当メソッドを写して WPF への依存を外したものです（どれも Windows 版と同じ Ms-PL）。

```bash
cd tools/vbref
dotnet build
python3 gen.py 60 path/to/song.xml path/to/other.lrc   # cases/ に期待値を書き出す
cd ../.. && VBREF_DIR=tools/vbref npm test
```

- 文字コードの判定は Ude の代わりに「UTF-8 として読めれば UTF-8、だめなら Shift_JIS」にしている（Web 版と同じ）
- カルチャを InvariantCulture にしている。macOS・Linux の .NET（ICU）で ja-JP にすると、String.StartsWith がひらがなとカタカナを同じとみなし、
  Windows（.NET Framework）と結果が変わるため
- `bin/`・`obj/`・`cases/`・`scen.txt` はリポジトリに入れない
