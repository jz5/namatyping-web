Imports System.Text
Imports System.Text.RegularExpressions
Imports System.Collections.ObjectModel
Imports Pronama.NamaTyping.Model
Imports Pronama.NamaTyping.NicoVideo.Comments

Namespace NicoVideo.Comments
    Public Enum ChatSource
        General = 0
        Premium = 1
        Alert = 2
        Broadcaster = 3
        [Operator] = 6
        BackstagePass = 7
    End Enum
    Public Class LiveCommentMessage
        Public Property No As Integer
        Public Property UserId As String
        Public Property Content As String
        Public Property Source As ChatSource
        Public ReadOnly Property Text As String
            Get
                Return Content
            End Get
        End Property
    End Class
    Public Class CommentReceivedEventArgs
        Inherits EventArgs
        Public Sub New(c As LiveCommentMessage)
            Comment = c
        End Sub
        Public Property Comment As LiveCommentMessage
    End Class
End Namespace

Namespace ViewModel
    Public Enum MessageKind
        None
        System
        NameEntry
        Filtered
        Other
    End Enum
    Public Class MainViewModel
        Friend Const RemoveSymbols As String = "['’.]+"
        Public ShowNameEntryMessages As Boolean = True
        Public ShowPointMessages As Boolean = True
        Public ShowFilteredMessages As Boolean = True
        Public ShowOtherMessages As Boolean = False
        Public DisplayCommentPattern As String = "■"
        Public IsExampleMode As Boolean = False
        Public ReverseRank As Boolean = True
        Public _highlightUsers As String = ""
        Public Playing As Boolean
        Public Messages As New List(Of String)
        Public _lyrics As Lyrics
        Public _lyricsIndex As Integer
        Public _startDateTime As DateTime
        Public Member As New Dictionary(Of String, User)
        Public _rankedUsersQueue As New Queue(Of User)
        Public RankedUsers As New List(Of User)
        Private Sub OnMessageAdded()
        End Sub
        Private ReadOnly Property Dispatcher As FakeDispatcher = New FakeDispatcher
        Public Sub Play()
            _lyricsIndex = 0
            _startDateTime = Now
            Playing = True
            For Each m In Member.Values
                m.Reset()
            Next
        End Sub
        Public Sub Inject(comment As LiveCommentMessage)
            LiveProgramClient_CommentReceived(Me, New CommentReceivedEventArgs(comment))
        End Sub
        Private Sub AddMessage(no As Integer, message As String, kind As MessageKind)

            If kind = MessageKind.None OrElse
                (kind = MessageKind.System AndAlso ShowPointMessages) OrElse
                (kind = MessageKind.Filtered AndAlso ShowFilteredMessages) OrElse
                (kind = MessageKind.Other AndAlso ShowOtherMessages) OrElse
                (kind = MessageKind.NameEntry AndAlso ShowNameEntryMessages) Then

                'If _Message.Count > 5 Then
                '    _Message.RemoveAt(0)
                'End If
                Messages.Add($"{no}: {message}")
                OnMessageAdded()
            End If

        End Sub
        Private Sub LiveProgramClient_CommentReceived(sender As Object, e As CommentReceivedEventArgs)

            If Not Dispatcher.CheckAccess Then
                Dispatcher.Invoke(New Action(Of Object, CommentReceivedEventArgs)(AddressOf LiveProgramClient_CommentReceived), New Object() {sender, e})
                Exit Sub
            End If

            If e.Comment.Source <> ChatSource.Broadcaster AndAlso
                e.Comment.Source <> ChatSource.General AndAlso
                e.Comment.Source <> ChatSource.Premium Then
                Exit Sub
            End If

            ' 
            If ShowFilteredMessages AndAlso
               (DisplayCommentPattern.Trim = "" OrElse e.Comment.Text.StartsWith(DisplayCommentPattern.Trim)) Then
                AddMessage(e.Comment.No, e.Comment.Text, MessageKind.Filtered)
            End If

            If (e.Comment.Source = ChatSource.Broadcaster OrElse e.Comment.Source = ChatSource.Operator) AndAlso e.Comment.Text.StartsWith("/disconnect") Then
                Exit Sub
            End If

            ' コメント番号追加
            If Member.ContainsKey(e.Comment.UserId) Then
                Member(e.Comment.UserId).RecentCommentDateTime = Now
            End If

            ' 名前
            NameEntryProcedure(e.Comment)

            If Playing Then
                TypingProcedure(e.Comment)
            End If

            ' TODO Pointメッセージ表示時は非表示
            If ShowOtherMessages Then
                AddMessage(e.Comment.No, e.Comment.Text, MessageKind.Other)
            End If

        End Sub

        Protected Function NameEntryProcedure(comment As LiveCommentMessage) As Boolean

            If Not Regex.IsMatch(comment.Text, "^(@|＠).+$") Then
                Return False
            End If

            Dim name = comment.Text.Substring(1).Replace(vbCr, " ").Replace(vbLf, " ").Replace(vbTab, " ").Replace("　", " ").Trim

            ' コメントユーザー固有の設定
            Dim settingFlags = ""
            Dim m = Regex.Match(name, "(?<name>.+)\s*[[［](?<flags>.+)[\]］]\s*$")
            If m.Success Then
                Dim flags = Regex.Replace(m.Groups.Item("flags").Value.Normalize(NormalizationForm.FormKC), "\s+", "")
                If flags <> "" Then
                    settingFlags = String.Join("", From flag In NamaTyping.User.SettingFlagList.Values Where flags.Contains(flag) Select flag)
                End If
                name = m.Groups("name").Value
            End If

            'If comment.ContainsNGWords Then
            '    name = "名無し（NGコメ）"
            'Else
            If name.Length > 16 Then
                name = name.Substring(0, 16)
            End If
            'End If

            Dim user As User
            Dim settingFlagsChanged = False
            If Not Member.ContainsKey(comment.UserId) Then
                ' ユーザー追加 MEMO ユーザー追加場所は2か所
                user = New User With {.Name = name, .SettingFlags = settingFlags, .Premium = comment.Source, .Id = comment.UserId}
                Member.Add(comment.UserId, user)

                AddMessage(comment.No, "名前設定: " & user.Name, MessageKind.NameEntry)
                If settingFlags <> "" Then
                    settingFlagsChanged = True
                End If
            Else
                ' 名前変更
                user = Member(comment.UserId)
                AddMessage(comment.No, "名前変更: " & user.Name & " → " & name, MessageKind.NameEntry)
                user.Name = name
                If settingFlags <> user.SettingFlags Then
                    user.SettingFlags = settingFlags
                    settingFlagsChanged = True
                End If
            End If

            If settingFlagsChanged Then
                Dim settings = If(
                    user.SettingFlags <> "",
                    String.Join("", From flag In User.SettingFlagList Where user.SettingFlags.Contains(flag.Value) Select $"「{flag.Key}」"),
                    "設定を削除"
                )
                AddMessage(comment.No, $"ユーザー設定変更: {user.Name}: {settings}", MessageKind.None)
            End If

            Return True
        End Function

        Private Sub TypingProcedure(comment As LiveCommentMessage)

            If Not Member.ContainsKey(comment.UserId) Then
                ' ユーザー追加 MEMO ユーザー追加場所は2か所
                Dim newUser = New User With {.Premium = comment.Source, .Id = comment.UserId}
                newUser.RecentCommentDateTime = Now
                Member.Add(comment.UserId, newUser)
            End If

            Dim user = Member(comment.UserId)
            Dim texts = comment.Text.ToLyricsWords(True).Split(New String() {" "}, StringSplitOptions.RemoveEmptyEntries)

            ' TODO nest解消

            For Each t In texts
                Dim scored = False
                Do
                    For i = user.LyricsIndex To _lyricsIndex - 1

                        Dim start = 0
                        If user.LyricsIndex = i Then
                            start = user.LyricsSubIndex
                        End If

                        For j = start To _lyrics.Lines(i).Words.Count - 1
                            If t.StartsWith(_lyrics.Lines(i).Words(j)) Then
                                Dim point As Integer

                                ' Point
                                point = _lyrics.Lines(i).Yomi(j).Length * 3

                                user.RawScore += point

                                ' ---
                                Dim skipped = True
                                If i = user.LyricsIndex Then
                                    If j = user.LyricsSubIndex Then
                                        skipped = False
                                    End If
                                ElseIf i = user.LyricsIndex + 1 Then
                                    If j = 0 AndAlso user.LyricsSubIndex = _lyrics.Lines(i - 1).Words.Count Then
                                        skipped = False
                                    End If
                                End If
                                If skipped Then
                                    user.ScoringResults.Add(New ScoringResult With {
                                                            .Rating = Rating.Skip})
                                End If
                                ' ---

                                user.LyricsIndex = i
                                user.LyricsSubIndex = j + 1

                                AddMessage(comment.No, "Great! " & user.Name & " " & _lyrics.Lines(i).Words(j), MessageKind.System)
                                user.ScoringResults.Add(New ScoringResult With {
                                                        .LineIndex = i,
                                                        .WordIndex = j,
                                                        .Text = _lyrics.Lines(i).Words(j),
                                                        .Rating = Rating.Great,
                                                        .CommentNo = comment.No})

                                If t.Length > _lyrics.Lines(i).Words(j).Length Then
                                    t = t.Substring(_lyrics.Lines(i).Words(j).Length)
                                Else
                                    Exit Do
                                End If

                                scored = True

                            Else
                                Dim yomi = t.ToHiragana(_lyrics.ReplacementWords)
                                If yomi.StartsWith(_lyrics.Lines(i).Yomi(j)) Then

                                    ' Point
                                    Dim point As Integer
                                    point = _lyrics.Lines(i).Yomi(j).Length * 2

                                    user.RawScore += point


                                    ' ---
                                    Dim skipped = True
                                    If i = user.LyricsIndex Then
                                        If j = user.LyricsSubIndex Then
                                            skipped = False
                                        End If
                                    ElseIf i = user.LyricsIndex + 1 Then
                                        If j = 0 AndAlso user.LyricsSubIndex = _lyrics.Lines(i - 1).Words.Count Then
                                            skipped = False
                                        End If
                                    End If
                                    If skipped Then
                                        user.ScoringResults.Add(New ScoringResult With {
                                                                .Rating = Rating.Skip})
                                    End If
                                    ' ---

                                    user.LyricsIndex = i
                                    user.LyricsSubIndex = j + 1

                                    AddMessage(comment.No, "Good! " & user.Name & " " & _lyrics.Lines(i).Yomi(j), MessageKind.System)
                                    user.ScoringResults.Add(New ScoringResult With {
                                                            .LineIndex = i,
                                                            .WordIndex = j,
                                                            .Text = _lyrics.Lines(i).Yomi(j),
                                                            .Rating = Rating.Good,
                                                            .CommentNo = comment.No})


                                    If yomi.Length > _lyrics.Lines(i).Yomi(j).Length Then
                                        t = yomi.Substring(_lyrics.Lines(i).Yomi(j).Length)
                                    Else
                                        Exit Do
                                    End If

                                    scored = True

                                ElseIf scored And user.SettingFlags.Contains(NamaTyping.User.SettingFlagList("improve english lyrics")) Then
                                    Exit Do

                                End If
                            End If

                        Next
                    Next

                    user.ScoringResults.Add(New ScoringResult With {
                           .Text = t,
                           .Rating = Rating.None,
                           .CommentNo = comment.No})

                    Exit Do
                Loop


            Next

            'ShowScoringResults(user)
        End Sub
        Public Sub ShowRanking()

            RankedUsers.Clear()
            _rankedUsersQueue.Clear()

            Dim maxScore = 0
            For Each l In _lyrics.Lines
                For Each ll In l.Yomi
                    maxScore += ll.Length * 3
                Next
            Next

            Dim ids = _highlightUsers.Split(New Char() {","c}, StringSplitOptions.None).Select(Function(id) id.Trim()).ToList
            For Each m In Member.Keys
                Member(m).Highlighted = ids.Contains(m)
            Next

            For Each m In Member.Values
                m.NormalizeScore(maxScore)
                'm.NormalizedScore = Convert.ToInt32(m.Score / maxScore * 1000.0)
            Next

            Dim orderedMember = From m In Member.Values
                                Where m.RecentCommentDateTime >= _startDateTime
                                Order By m.NormalizedScore Descending, m.TotalScore Descending, m.PreviousRank Ascending


            Dim rank = 1
            Dim index As Integer
            Dim prevRank As Integer

            'Dim data As New RankDataViewModel

            For Each m In orderedMember

                ' お手本モード、一度でもお手本モードにしたら採点に反映しないようにする
                If IsExampleMode AndAlso m.Premium = 3 Then
                    Continue For
                End If


                    If index > 0 AndAlso prevRank > m.NormalizedScore Then
                        rank = index + 1
                    End If

                    m.Rank = rank
                    'data.Rank = rank
                    'data.Score = m.NormalizedScore
                    'data.User = m

                    _rankedUsersQueue.Enqueue(m)

                    prevRank = m.NormalizedScore
                    index += 1

            Next

            ' ランクを逆順にする
            If ReverseRank Then
                Dim list = New List(Of User)
                For Each i In _rankedUsersQueue
                    list.Insert(0, i)
                Next
                _rankedUsersQueue.Clear()
                For Each i In list
                    _rankedUsersQueue.Enqueue(i)
                Next
            End If

            ' 表示時間の調整
            Dim spanSeconds = 1.0
            Dim durationSenconds = orderedMember.Count * spanSeconds
            If durationSenconds > 20 Then
                durationSenconds = 20
                spanSeconds = durationSenconds / orderedMember.Count
            End If


            '#If DEBUG Then
            '            For i = 0 To 3
            '                RankDataQueue.Enqueue(New RankDataViewModel With {.Rank = 999, .Score = 0, .User = New User With {.Name = "hoge"}})
            '            Next
            '#End If

        End Sub
    End Class
    Public Class FakeDispatcher
        Public Function CheckAccess() As Boolean
            Return True
        End Function
        Public Sub Invoke(d As [Delegate], args As Object())
        End Sub
    End Class
End Namespace
