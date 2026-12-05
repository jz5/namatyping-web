Imports System.IO
Imports System.Text
Friend NotInheritable Class TextEncoding
    Friend Shared Function ReadAllText(file As String, Optional ByRef encoding As Encoding = Nothing) As String
        If encoding Is Nothing Then
            Dim bytes = IO.File.ReadAllBytes(file)
            Try
                Dim strict = New UTF8Encoding(False, True)
                Dim s = strict.GetString(bytes)
                encoding = Encoding.UTF8
                If s.Length > 0 AndAlso s(0) = ChrW(&HFEFF) Then s = s.Substring(1)
                Return s
            Catch ex As DecoderFallbackException
                encoding = Encoding.GetEncoding("Shift_JIS")
                Return encoding.GetString(bytes)
            End Try
        Else
            Return IO.File.ReadAllText(file, encoding)
        End If
    End Function
    Friend Shared Iterator Function ReadLinesWithoutBlankLines(text As String) As IEnumerable(Of String)
        Using reader = New StringReader(text)
            While reader.Peek() <> -1
                Dim line = reader.ReadLine()
                If line IsNot "" Then
                    Yield line
                End If
            End While
        End Using
    End Function
End Class
