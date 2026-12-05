Imports System.IO
Imports System.Text
Imports System.Text.Json
Imports Pronama.NamaTyping.Model
Imports Pronama.NamaTyping.ViewModel
Imports Pronama.NamaTyping.NicoVideo.Comments

Module Program
    ' 使い方: vbref <lyrics.xml|lrc> <scenario.txt>
    ' scenario の行: "show N"（表示済みの行数を N にする） / "c userId source text" / "play" / "stop"
    Sub Main(args As String())
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance)
        Globalization.CultureInfo.CurrentCulture = Globalization.CultureInfo.InvariantCulture
        Dim l = New Lyrics
        Dim err As String = Nothing
        Dim ok = l.TryLoad(args(0), err)
        Dim vm = New MainViewModel With {._lyrics = l}
        Dim no = 0
        Dim out = New List(Of Object)
        If args.Length > 1 Then
            For Each line In File.ReadAllLines(args(1))
                Dim p = line.Split(" "c, 4)
                Select Case p(0)
                    Case "play"
                        vm.Play()
                    Case "show"
                        vm._lyricsIndex = Integer.Parse(p(1))
                    Case "c"
                        no += 1
                        vm.Inject(New LiveCommentMessage With {.No = no, .UserId = p(1), .Source = CType(Integer.Parse(p(2)), ChatSource), .Content = If(p.Length > 3, p(3), "")})
                    Case "stop"
                        vm.Playing = False
                        vm.ShowRanking()
                        out.Add(New With {.ranking = vm._rankedUsersQueue.Select(Function(u) New With {u.Id, u.Name, u.Rank, u.Score, u.TotalScore, u.RawScore}).ToList()})
                End Select
            Next
        End If
        Dim result = New With {
            ok, err, l.Title, l.Offset, l.Speed, l.WipeEnabled,
            .Replacement = l.ReplacementWords.Select(Function(kv) New String() {kv.Key, kv.Value}).ToList(),
            .Lines = l.Lines.Select(Function(x) New With {x.TextWithTimeTag, x.TimePosition, x.Text, x.Words, x.Yomi}).ToList(),
            vm.Messages,
            .Users = vm.Member.Values.Select(Function(u) New With {u.Id, u.Name, u.RawScore, u.LyricsIndex, u.LyricsSubIndex, u.SettingFlags,
                .Results = u.ScoringResults.Select(Function(r) New With {.Rating = r.Rating.ToString(), r.Text, r.LineIndex, r.WordIndex, r.CommentNo}).ToList()}).ToList(),
            .Rankings = out
        }
        Console.WriteLine(JsonSerializer.Serialize(result, New JsonSerializerOptions With {.Encoder = Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping}))
    End Sub
End Module
