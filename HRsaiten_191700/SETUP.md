共有ランキングの準備(Firebase・無料)
同じQRコードから遊んだ人の記録を、全員で同じランキングに並べるための準備です。
Googleの無料サービス「Firebase」の中にある「Firestore」をデータの置き場所に使います。
最初に1回だけ、20分ほどの作業です。料金はかかりません(無料の Spark プランのまま)。
ランキングは 「今週」(月曜の朝5時で切り替え)と「今月」(1日の朝5時で切り替え) の2つです。
週と月の両方が終わった記録と写真(お店用の大きい写真は、その日が終わったら)は、手順 3-4 のスプレッドシートが1時間ごとに自動で Firebase から消します。
0. 他の担当者の Google アカウントで作るとき
パスワードを借りてログインするのではなく、持ち主の方にプロジェクトを作ってもらい、自分をメンバーに追加してもらうのがおすすめです
(借りたアカウントでのログインは、2段階認証で止まったり、不正ログインと判定されたりしやすいためです)。
持ち主の方が、下の手順1でプロジェクトを作ります。
持ち主の方が、左上の歯車 →「ユーザーと権限」→「メンバーを追加」で、作業する人の Gmail を 「編集者」(または「オーナー」)で追加します。
作業する人は、届いた招待を受けると、自分の Google アカウントのまま、手順2から最後まで進められます。
スプレッドシートと Apps Script(手順 3-4)も、作業する人のアカウントで作って大丈夫です。
1. Firebase のプロジェクトを作る
パソコンで https://console.firebase.google.com を開き、お店のGoogleアカウントでログインします。
「プロジェクトを作成」を押し、名前を入れます(例: `happyring`)。
Gemini と Googleアナリティクスは「オフ」で大丈夫です。「プロジェクトを作成」を押します。
料金プランは Spark(無料) のままにします。クレジットカードは登録しません。
2. データの置き場所(Firestore)を作る
左のメニューの「Database と Storage」(または「構築」)→「Firestore」を開き、「データベースを作成」を押します。
場所は `asia-northeast1 (Tokyo)` を選びます(後から変えられません)。
「本番環境モード」を選んで作成します。
3. 書き込みのルールを貼る
Firestore の画面の上にある「ルール」タブを開き、中身をすべて消して、下の内容を貼り付けて「公開」を押します。
このルールでできること:
QRコードやURLからページを開いた人が、ランキングに記録できる
記録した本人(同じスマホ)だけが、自分の記録を消せる。他人の記録は書き換えも削除もできない
一言・写真(`entries`・`photos`)と記録の控え(`private`)は、ページからは誰も読めない(スプレッドシートに5分ごとに書き写され、書き写したら Firebase からは消える)
おかしな形のデータ、大きすぎるデータ、時刻をごまかしたデータは断る
```
rules\_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() { return request.auth != null; }
    function d() { return request.resource.data; }

    // ランキング(誰でも見られる)
    match /scores/{id} {
      allow read: if true;
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['name','score','rings','scores','createdAt','hash','day','week','month','uid','expireAt'])
        \&\& d().keys().hasAll(\['name','score','rings','createdAt','day','week','month','uid','expireAt'])
        \&\& d().expireAt is timestamp \&\& d().expireAt < request.time + duration.value(35, 'd')
        \&\& d().uid == request.auth.uid
        \&\& existsAfter(/databases/$(database)/documents/private/$(id))
        \&\& d().name is string \&\& d().name.size() >= 1 \&\& d().name.size() <= 12
        \&\& d().score is int \&\& d().score >= 0 \&\& d().score <= 100
        \&\& d().rings is int \&\& d().rings >= 0 \&\& d().rings <= 30
        \&\& (!('scores' in d()) || (d().scores is map \&\& d().scores.size() <= 4))
        \&\& (!('hash' in d()) || (d().hash is string \&\& d().hash.size() <= 64))
        \&\& d().createdAt is int
        \&\& d().createdAt <= request.time.toMillis() + 300000
        \&\& d().createdAt >= request.time.toMillis() - 21600000
        \&\& d().day is string \&\& d().day.size() == 10
        \&\& d().week is string \&\& d().week.size() == 10
        \&\& d().month is string \&\& d().month.size() == 7;
      allow delete: if signedIn() \&\& resource.data.uid == request.auth.uid;
      allow update: if false;
    }

    // お店だけが見る控え(感想)。ページからは読めない・消せない
    match /private/{id} {
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['memo','name','score','createdAt','uid','device'])
        \&\& d().uid == request.auth.uid
        \&\& (!('device' in d()) || (d().device is string \&\& d().device.size() <= 40))
        \&\& d().memo is string \&\& d().memo.size() <= 10
        \&\& d().name is string \&\& d().name.size() <= 12
        \&\& d().score is int \&\& d().createdAt is int;
      allow read, update, delete: if false;
    }

    // ランキングの小さな写真
    match /thumbs/{id} {
      allow read: if true;
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['img','uid','expireAt'])
        \&\& d().expireAt is timestamp \&\& d().expireAt < request.time + duration.value(35, 'd')
        \&\& d().uid == request.auth.uid
        \&\& d().img is string \&\& d().img.size() < 60000
        \&\& d().img.matches('^data:image/jpeg;base64,\[A-Za-z0-9+/=]+$')
        \&\& get(/databases/$(database)/documents/scores/$(id)).data.uid == request.auth.uid;
      allow delete: if signedIn() \&\& resource.data.uid == request.auth.uid;
      allow update: if false;
    }

    // 採点結果を見たときに届く、時刻・端末・ひとこと・点数。ページからは読めない
    match /entries/{id} {
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['memo','score','createdAt','uid','device'])
        \&\& d().uid == request.auth.uid
        \&\& d().memo is string \&\& d().memo.size() >= 1 \&\& d().memo.size() <= 10
        \&\& d().score is int \&\& d().score >= 0 \&\& d().score <= 100
        \&\& d().createdAt is int
        \&\& d().createdAt <= request.time.toMillis() + 300000
        \&\& d().createdAt >= request.time.toMillis() - 21600000
        \&\& (!('device' in d()) || (d().device is string \&\& d().device.size() <= 40));
      allow read, update, delete: if false;
    }

    // お店に届ける大きい写真(採点結果を見たときに、ひとことと一緒に届く)。ページからは読めない
    match /photos/{id} {
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['img','uid','createdAt','expireAt'])
        \&\& d().expireAt is timestamp \&\& d().expireAt < request.time + duration.value(9, 'd')
        \&\& d().uid == request.auth.uid
        \&\& d().createdAt is int
        \&\& d().img is string \&\& d().img.size() < 400000
        \&\& d().img.matches('^data:image/jpeg;base64,\[A-Za-z0-9+/=]+$')
        \&\& getAfter(/databases/$(database)/documents/entries/$(id)).data.uid == request.auth.uid;
      allow read, update, delete: if false;
    }

    // 何人が、どこまで進んだか(離脱率)。段階・時刻・端末・匿名の番号だけ。ページからは読めない
    match /events/{id} {
      allow create: if signedIn()
        \&\& d().keys().hasOnly(\['step','at','day','uid','device','expireAt'])
        \&\& (!('device' in d()) || (d().device is string \&\& d().device.size() <= 40))
        \&\& d().uid == request.auth.uid
        \&\& d().step in \['open','start','photo','score','save']
        \&\& d().at is int
        \&\& d().at <= request.time.toMillis() + 300000
        \&\& d().at >= request.time.toMillis() - 21600000
        \&\& d().day is string \&\& d().day.size() == 10
        \&\& d().expireAt is timestamp \&\& d().expireAt < request.time + duration.value(10, 'd');
      allow read, update, delete: if false;
    }
  }
}
```
3-2. 匿名ログインをオンにする
「記録した本人だけが消せる」ために、スマホごとに目に見えない番号を配ります(名前もパスワードも不要)。
左のメニューの「セキュリティ」→「Authentication」を開き、「始める」を押します。
「ログイン方法」タブで 「匿名」 を選び、「有効にする」をオンにして「保存」を押します。
3-3. 古い記録と写真を自動で消す
ランキングは「今週」と「今月」だけなので、週と月の両方が終わった記録と写真は残しておく必要がありません。
データには「消してよい日時」(`expireAt`)が付いています。
記録(`scores`)・ランキングの写真(`thumbs`): その月が終わる、次の月の1日の朝5時(月末の記録で、週が月をまたぐときは、その週が終わる次の月曜の朝5時)
お店用の大きい写真(`photos`): その日が終わる、次の朝5時(容量のほとんどがこの写真なので、毎日消します。見たいときは、その日のうちに Firebase の画面で見てください)
次の手順 3-4 のスプレッドシートを設定すると、1時間ごとに、この日時を過ぎたものを自動で消します。 無料プランのまま、ずっと動き続けます。
感想の控え(`private`)は、スプレッドシートに書き写したあとで Firebase から消します。スプレッドシートの記録は消えません。
すぐ消したいときは、Apps Script で関数 `cleanup` を選んで「▶ 実行」を押します。
Firebase の「TTL」(自動削除)機能は、料金プランを Blaze(従量課金)にしないと使えません。このページでは使いません。
3-4. 感想をスプレッドシートに送る・古いデータを自動で消す(おすすめ)
日時・端末・写真・一言・ニックネーム・点数が、Googleスプレッドシートに5分ごとに自動で入ります。写真はセルの中に入り、Google ドライブのフォルダ「なごのみせ ハッピーリング写真」にも元の大きさで保存されます(シートの「ドライブ」列にリンク)。Firebase から消えたあともシートとドライブで見られます。あわせて、手順 3-3 の自動削除も1時間ごとにここで動きます。
スプレッドシート側から Firebase を読みに行く仕組みなので、鍵を作ったりページに書いたりする必要はありません。
Firebase プロジェクトのオーナーか編集者の Google アカウントで作業してください(手順0)。
https://sheets.new で新しいスプレッドシートを作り、名前を付けます(例: `ハッピーリング記録`)。
メニューの「拡張機能」→「Apps Script」を開きます。
左の歯車「プロジェクトの設定」で 「"appsscript.json" マニフェスト ファイルをエディタで表示する」 にチェックを入れます。
左の「エディタ」(`< >`)に戻り、`appsscript.json` を開いて、中身をすべて次に置き換えます。
```
   {
     "timeZone": "Asia/Tokyo",
     "runtimeVersion": "V8",
     "exceptionLogging": "STACKDRIVER",
     "oauthScopes": \[
       "https://www.googleapis.com/auth/datastore",
       "https://www.googleapis.com/auth/spreadsheets.currentonly",
       "https://www.googleapis.com/auth/script.external\_request",
       "https://www.googleapis.com/auth/script.scriptapp",
       "https://www.googleapis.com/auth/drive"
     ]
   }
   ```
`コード.gs` を開き、中身をすべて消して、`HRsaiten\_191700/spreadsheet.gs` の中身を貼り付けます。
12行目の `PROJECT\_ID` が、Firebase の歯車 →「プロジェクトの設定」にある プロジェクト ID(`'nagonomise-happyring'`)になっていることを確かめます。上の 💾(保存)を押します。
上の関数の選択で `setup` を選び、「▶ 実行」を押します。
「承認が必要です」→ 自分のアカウント →「詳細」→「(安全ではないページ)に移動」→「許可」と進みます(自分で作ったスクリプトなので大丈夫です)。
スプレッドシートに「記録」シートができ、これまでの記録が入れば完了です。あとは5分ごとに自動で増え、週と月が終わった記録と写真は自動で消えます。
すぐ取り込みたいときは、関数 `importRecords` を選んで「▶ 実行」を押します。
端末は「iPhone iOS 18.1 / LINE」のように、OS と開いたアプリまでです(機種名はスマホが教えてくれないことが多いです)。この設定より前の記録は「-」になります。
1杯1行です。 お客さんが「採点結果を見る」を押した時点で、日時・端末・写真・一言・点数の行ができます(ランキングに記録しなくても届きます)。
そのあとランキングに記録すると、同じ行に ニックネーム が入ります。ニックネームが空の行は「採点したけれど記録しなかった一杯」です。
写真はお店用の写真(なければランキングの小さい写真)です。遊んでから1分たっていない分は、次の回(5分後)に入ります。
お客さんがランキングから記録を消しても、スプレッドシートには残ります。
感想の控え(`private`)は、スプレッドシートに書き写したら Firebase から消えます。スプレッドシートが唯一の保管場所になるので、「記録」シートの行は消さないでください。
「Firebase の読み書きに失敗」と出たら、Firebase プロジェクトのメンバー(オーナー・編集者)のアカウントで開いているか、プロジェクト ID が合っているか確認してください。
3-5. 何人がQRを読み込み、どこでやめたか(離脱率)を見る
ページを開いた人が、どこまで進んだかを数えて、スプレッドシートの 「離脱率」 シートに日ごとに出します。
列	数えるもの
QR読み込み	ページを開いた
はじめる	「はじめる」を押して撮影画面に進んだ
撮影	写真を撮った(選んだ)
採点	点数まで見た
記録	ランキングに記録した
採点まで・記録まで	QR読み込みの人のうち、そこまで進んだ割合
離脱率	QR読み込みの人のうち、記録しなかった割合
人数は「その日(朝5時で切り替え)に、そこまで進んだスマホの台数」です。同じスマホが何度開いても1人です。
送るのは「段階・時刻・端末(「iPhone iOS 18.1 / LINE」のような OS と開いたアプリ)・スマホごとの匿名の番号」だけです。名前・写真・位置などは送りません。
1件ずつの記録は「アクセス」シートに、日付・日時・段階・端末・端末ID の順で入ります。QRを読み込んだ時点の日時と端末も、ここで分かります(集計のもとなので消さないでください)。Firebase からは取り込んだら消えます。
QRコード以外(URLを直接開くなど)で開いた人も「QR読み込み」に入ります。
すでに動かしているお店での切り替え手順(1回だけ)
Firebase の「Firestore」→「ルール」を、手順3のルールに貼り直して「公開」を押します(`events` と `entries` が増え、`photos` が変わりました)。
スプレッドシートの「拡張機能」→「Apps Script」で `コード.gs` を、新しい `spreadsheet.gs` の中身に貼り替えて 💾 保存します。
関数 `importRecords` を選んで「▶ 実行」を押すと、「アクセス」と「離脱率」のシートができます(最初は0人)。あとは5分ごとに自動で増えます(自動の設定は今のままで大丈夫です)。
4. アプリの設定をコピーする
プロジェクトの最初の画面(「プロジェクトの概要」)で、プロジェクト名の下にある 「+ アプリを追加」 を押します。
(左上の「プロジェクトの概要」の横の 歯車 →「プロジェクトの設定」→ 下の「マイアプリ」からでも同じです)
`</>`(ウェブ) のマークを押し、名前(例: `happyring-web`)を入れて「アプリを登録」を押します。
「Firebase Hosting も設定する」のチェックは不要です。
表示された `const firebaseConfig = { ... };` の `{` から `}` までをコピーします。
5. index.html に貼る
`HRsaiten\_191700/index.html` の中にある次の行を探します。
```
const FIREBASE\_CONFIG = null;
```
`null` の部分を、コピーした `{ ... }` に置き換えて保存し、GitHubに上げます。
```
const FIREBASE\_CONFIG = { apiKey: "AIza...", authDomain: "happyring-xxxx.firebaseapp.com", projectId: "happyring-xxxx", storageBucket: "happyring-xxxx.firebasestorage.app", messagingSenderId: "1234567890", appId: "1:1234567890:web:abcdef" };
```
この設定はパスワードではなく、置き場所の住所のようなものです(Googleも「公開して問題ない」としています)。
守りは手順3のルールと、手順7・8の制限が担当します。
6. 初回だけ「インデックス」を作る
QRコードのページを開き、ランキング画面を開きます。
「ランキングを読み込めませんでした」と、その下に `https://console.firebase.google.com/...` のリンクが出ます。
そのリンクを開き、「インデックスを作成」を押します。
「今週」と「今月」のタブで1回ずつ(合計2回)出ます。どちらも作成してください。
数分待つと、ランキングが表示されるようになります。
リンクが出ないときは、Firestore の「インデックス」タブ →「複合」→「インデックスを作成」で、次の2つを作ります。
コレクション	フィールド1	フィールド2
`scores`	`week`(昇順)	`score`(降順)
`scores`	`month`(昇順)	`score`(降順)
7. 鍵(APIキー)を、お店のページ専用にする(強くおすすめ)
設定の中の `apiKey` を、お店のページ以外からは使えないようにします。
https://console.cloud.google.com/apis/credentials を開き、上のプロジェクト選択で Firebase と同じプロジェクトを選びます。
「APIキー」の一覧にある 「Browser key (auto created by Firebase)」 を開きます。
「アプリケーションの制限」 で「ウェブサイト」を選び、次を追加します。
`https://010m-xtech.github.io/\*`(GitHub Pages のアドレス。違うアドレスで公開している場合はそのアドレス)
「API の制限」 で「キーを制限」を選び、Cloud Firestore API・Identity Toolkit API・Token Service API・Firebase App Check API にチェックを入れます(匿名ログインに後ろの3つが必要です)。
「保存」を押します(反映まで数分かかります)。
8. App Check で、お店のページ以外からの書き込みを断る(任意・さらに強く)
https://www.google.com/recaptcha/admin/create を開き、種類は reCAPTCHA v3、ドメインに `010m-xtech.github.io` を入れて作成します。
「サイトキー」と「シークレットキー」が表示されます。
Firebase の左メニュー「セキュリティ」→「App Check」→「アプリ」タブで、ウェブアプリを選び「reCAPTCHA」を登録します。ここに シークレットキー を貼ります。
`index.html` の `const APPCHECK\_SITE\_KEY = null;` の `null` を、サイトキー(`"6Le..."` のように "" で囲む)に置き換えてGitHubに上げます。
シークレットキーは index.html に書かないでください。
1日ほど遊んでもらって、App Check の画面で「確認済みのリクエスト」が増えていたら、「API」タブの Cloud Firestore で「適用」を押します。
これで、このページ以外からの読み書きは断られるようになります。
GitHub で「シークレットが見つかりました」と警告が出たとき
GitHub は `AIza` で始まる文字を見つけると、念のため警告を出すことがあります。
Firebase のウェブ用の `apiKey` は、ページに書いて公開する前提のもので、手順3のルールと手順7の制限で守られています。
手順7を済ませたうえで、警告の画面で 「Close as」→「Won't fix」(または「False positive」)を選んで閉じて大丈夫です。
サービスアカウントの鍵(JSONファイル)や、reCAPTCHA のシークレットキーは、絶対に GitHub に上げないでください。
お店のQRコードを作る
ページのアドレス(例: `https://010m-xtech.github.io/TEST2/HRsaiten\_191700/`)を、そのままQRコードにします。
知っておいてほしいこと
無料枠: 1日あたり読み込み5万回・書き込み2万回まで無料です。1日に数百人が遊ぶくらいなら十分に収まります。
Spark(無料)プランのままなら、枠を超えても請求は来ません(その日は止まるだけです)。
「今週」の区切り: 月曜の朝5時で切り替わります。閉店が日付をまたいでも、その晩は同じ日として数えます。
「今月」の区切り: 1日の朝5時で切り替わります。
記録を消したいとき: 記録した本人は、同じスマホのランキング画面の「自分の記録を消す」で消せます。
お店が今すぐ消すときは、Firebase の画面の「Firestore」→「データ」で、`scores` と `thumbs` から同じIDのドキュメントを削除します
(ゲームに出ている名前・点数は `scores`、写真は `thumbs`)。`photos` はお店用の大きい写真で、ゲームには出ません。感想は、スプレッドシートに残ります。
点数のごまかし: 採点はお客さんのスマホの中で行うため、詳しい人がその気になれば、うその点数を送ることはできてしまいます。気になる記録は上の方法で消してください。
GitHub リポジトリを触れる人: リポジトリの「Settings」→「Collaborators」に載っている人だけが書き換えられます。知らない人が入っていないか、ときどき確認してください。
