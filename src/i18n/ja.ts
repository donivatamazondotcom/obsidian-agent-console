/**
 * Japanese (日本語) string catalog — settings, notices, and modals (phases 1–3).
 *
 * Factory-wrapped: instantiated only when Japanese is the active locale.
 * Partial against the English contract; missing keys fall back to English.
 * Keys holding literal values (example commands, folder names, KEY=VALUE
 * samples) are intentionally omitted — the English/literal value is
 * correct for every locale.
 *
 * Machine-translated; no native-speaker review yet. Corrections welcome —
 * see CONTRIBUTING.md for the translation-fix PR path.
 */
import type { en } from "./en";

export const ja = (): Partial<Record<keyof typeof en, string>> => ({
	"settings.heading.agents": "エージェント",
	"settings.defaultWorkingDirectory.name": "デフォルトの作業ディレクトリ",
	"settings.defaultWorkingDirectory.placeholder":
		"空欄の場合は保管庫のルートを使用します",
	"settings.defaultWorkingDirectory.button": "参照…",
	"settings.defaultWorkingDirectory.tooltip": "フォルダを選択",
	"settings.heading.builtInAgents": "組み込みエージェント",
	"settings.heading.customAgents": "カスタムエージェント",
	"settings.heading.chatBehavior": "チャットの動作",
	"settings.activeNoteAsDefault.name":
		"アクティブなノートをデフォルトのコンテキストにする",
	"settings.sessionTitle.name": "セッションタイトル",
	"settings.quickPromptsFolder.name": "クイックプロンプトのフォルダ",
	"settings.sendMessageShortcut.name": "メッセージ送信のショートカット",
	"settings.yourVaultContext.name": "保管庫のコンテキスト",
	"settings.editTheFullPrompt.name": "プロンプト全体を編集",
	"settings.editTheFullPrompt.button": "プロンプト全体を編集…",
	"settings.fullPrompt.name": "プロンプト全体",
	"settings.backToOptions.name": "オプションに戻る",
	"settings.backToOptions.button": "オプションに戻る",
	"settings.whatGetsSent.name": "送信される内容",
	"settings.resetToDefaults.name": "デフォルトにリセット",
	"settings.resetToDefaults.button": "デフォルトにリセット",
	"settings.heading.appearanceNotifications": "外観と通知",
	"settings.sidebarSide.name": "サイドバーの位置",
	"settings.sidebarSide.desc":
		"新しいチャットビューを開くサイドバーを選択します",
	"settings.chatFontSize.name": "チャットのフォントサイズ",
	"settings.showEmojis.name": "絵文字を表示",
	"settings.systemNotifications.name": "システム通知",
	"settings.heading.tabs": "タブ",
	"settings.restoreTabsOnStartup.name": "起動時にタブを復元",
	"settings.confirmBeforeClosingMultiple.name":
		"複数のチャットを閉じる前に確認",
	"settings.heading.permissions": "権限",
	"settings.exportFolder.name": "エクスポート先フォルダ",
	"settings.exportFolder.desc":
		"チャットのエクスポートファイルを保存するフォルダ",
	"settings.filename.name": "ファイル名",
	"settings.frontmatterTag.name": "フロントマターのタグ",
	"settings.includeImages.name": "画像を含める",
	"settings.includeImages.desc":
		"エクスポートした Markdown ファイルに画像を含めます",
	"settings.imageLocation.name": "画像の保存先",
	"settings.imageLocation.desc": "エクスポートした画像の保存先",
	"settings.customImageFolder.name": "カスタム画像フォルダ",
	"settings.autoExportOnNew.name": "新規チャット時に自動エクスポート",
	"settings.autoExportOnClose.name": "チャットを閉じるときに自動エクスポート",
	"settings.openNoteAfterExport.name": "エクスポート後にノートを開く",
	"settings.openNoteAfterExport.desc":
		"エクスポートが完了したら、そのノートを自動的に開きます",
	"settings.nodeJsPath.name": "Node.js のパス",
	"settings.heading.windowsSubsystemForLinux":
		"Windows Subsystem for Linux",
	"settings.enableWslMode.name": "WSL モードを有効にする",
	"settings.wslDistribution.name": "WSL ディストリビューション",
	"settings.wslDistribution.placeholder":
		"空欄の場合はデフォルトを使用します",
	"settings.debugMode.name": "デバッグモード",
	"settings.defaultAgent.name": "デフォルトのエージェント",
	"settings.defaultAgent.desc":
		"新しいチャットビューを開くときに使うエージェントを選択します。",
	"settings.apiKey.name": "API キー",
	"settings.path.name": "パス",
	"settings.arguments.name": "引数",
	"settings.environmentVariables.name": "環境変数",
	"settings.authentication.name": "認証",
	"settings.path.name2": "パス",
	"settings.arguments.name2": "引数",
	"settings.environmentVariables.name2": "環境変数",
	"settings.setup.name": "セットアップ",
	"settings.path.name3": "パス",
	"settings.arguments.name3": "引数",
	"settings.environmentVariables.name3": "環境変数",
	"settings.apiKey.name2": "API キー",
	"settings.path.name4": "パス",
	"settings.arguments.name4": "引数",
	"settings.environmentVariables.name4": "環境変数",
	"settings.apiKey.name3": "API キー",
	"settings.path.name5": "パス",
	"settings.arguments.name5": "引数",
	"settings.environmentVariables.name5": "環境変数",
	"settings.environmentVariables.button": "カスタムエージェントを追加",
	"settings.agentId.name": "エージェント ID",
	"settings.agentId.desc": "このエージェントを参照するための一意の識別子です。",
	"settings.agentId.tooltip": "このエージェントを削除",
	"settings.displayName.name": "表示名",
	"settings.displayName.desc": "メニューとヘッダーに表示されます。",
	"settings.path.name6": "パス",
	"settings.path.placeholder6": "コマンド名またはパス",
	"settings.arguments.name6": "引数",
	"settings.environmentVariables.name6": "環境変数",
	"settings.environmentVariables.button2": "コピー",
	"settings.environmentVariables.button3": "コピーしました！",
	"settings.environmentVariables.button4": "コピー",
	"settings.environmentVariables.button5": "自動検出",
	"settings.environmentVariables.button6": "検出中…",
	"settings.environmentVariables.button7": "見つかりません",
	"settings.environmentVariables.button8": "自動検出",
	"settings.environmentVariables.button9": "エラー",
	"settings.environmentVariables.button10": "自動検出",
	"settings.importSettingsFromAnother.name":
		"他のプラグインから設定をインポート",
	"settings.importSettingsFromAnother.button": "インポート…",
	"settings.workingDirectory.name": "作業ディレクトリ",
	"settings.workingDirectory.placeholder":
		"空欄の場合はグローバルのデフォルトを使用します",
	"settings.workingDirectory.button": "参照…",
	"settings.workingDirectory.tooltip": "フォルダを選択",
	"settings.activeNoteAsDefault.desc":
		"新しいチャットのコンテキストストリップに、アクティブなノートを自動的に追加します。つかむボタンでいつでも手動でノートを固定できます。",
	"settings.sessionTitle.desc":
		"新しいチャットのタブ名の付け方です。「エージェントの提案」は最初の返信でエージェントに短いタイトルを求め、届くまでは最初のメッセージを仮のタイトルにします。タブ名はいつでも手動で変更できます。",
	"settings.quickPromptsFolder.desc":
		"クイックプロンプトを探す保管庫のフォルダです。プロンプト 1 つにつき Markdown ノートを 1 つ使います。ノートの説明（または名前/タイトル/ファイル名）がラベルになり、本文がプロンプトの内容になります。変更はすぐに反映されます。",
	"settings.sendMessageShortcut.desc":
		"メッセージを送信するキーボードショートカットを選択します。注意：Cmd/Ctrl+Enter を使う場合、そのキーに割り当てられている他のホットキーを解除する必要があるかもしれません（設定 → ホットキー）。",
	"settings.sendMessageShortcut.desc2":
		"各チャットの最初のメッセージと一緒にエージェントへ送信され、Obsidian の中で自然に動作するのを助けます。ほとんどの場合、そのままで問題ありません。",
	"settings.yourVaultContext.desc":
		"エージェントに伝える自分用のメモです。ファイルの置き場所、命名やリンクの決まり、好みの口調などを書きます。プロンプトの末尾に追加され、この保管庫のすべてのチャットで同じ内容になります。",
	"settings.editTheFullPrompt.desc":
		"上級者向け：プロンプト全体を手動で編集します。下に表示されているテキストがあらかじめ入力された状態で開きます。ヘルパーセッションの案内は含まれません。プロンプト全体では、どのチャットにヘルパーがあるか判断できないためです。",
	"settings.fullPrompt.desc":
		"プロンプト全体を手動で編集しています。スイッチの設定はこのテキストに組み込まれており、個別には適用されません。下のプレビューが実際に送信される内容そのものです。",
	"settings.backToOptions.desc":
		"スイッチの設定に戻ります。手動で編集したテキストは、戻ってきたときのために保存されます。",
	"settings.whatGetsSent.desc":
		"最初のメッセージでエージェントが受け取るテキストをそのまま表示する読み取り専用プレビューです。",
	"settings.whatGetsSent.desc2":
		"ノートに関する行は、チャットのフォルダが保管庫の中にあるときだけ送信されます。",
	"settings.resetToDefaults.desc":
		"すべてのスイッチをオンにし、保管庫のコンテキストと手動編集したプロンプトを消去して、オプション表示に戻ります。",
	"settings.showEmojis.desc":
		"ツール呼び出し、思考、プラン、ターミナルブロックに絵文字アイコンを表示します。",
	"settings.systemNotifications.desc":
		"エージェントが返信を終えたとき、または権限を求めたときに通知を表示します。完了通知にはタブ名が表示され、クリックするとそのタブに切り替わります。Obsidian にフォーカスがある間は通知されません。",
	"settings.restoreTabsOnStartup.desc":
		"Obsidian の終了時に開いているタブを保存し、次回起動時に復元します。各ビューは自分のタブを独立して復元します。",
	"settings.confirmBeforeClosingMultiple.desc":
		"2 つ以上のチャットを一度に閉じる前に確認します（パネルでの Cmd+W、他のタブを閉じる、右側のタブを閉じる）。",
	"settings.filename.desc":
		"エクスポートするファイル名のテンプレートです。日付は {date}、時刻は {time} を使います",
	"settings.frontmatterTag.desc":
		"エクスポートしたノートに追加するタグです。ネストしたタグに対応しています（例：projects/agent-console）。空欄にすると無効になります。",
	"settings.customImageFolder.desc":
		"エクスポートした画像のフォルダパスです（保管庫のルートからの相対パス）",
	"settings.autoExportOnNew.desc":
		"新しいチャットを始めるときに、現在のチャットを自動的にエクスポートします",
	"settings.autoExportOnClose.desc":
		"チャットビューを閉じるときに、現在のチャットを自動的にエクスポートします",
	"settings.nodeJsPath.desc":
		"Node.js のパスです。通常は空欄のままにします。node が標準以外の場所にあるときだけ必要です（絶対パスを入力、例：/usr/local/bin/node）。",
	"settings.nodeJsPath.placeholder":
		"空欄のまま（ログインシェルが自動解決します）",
	"settings.enableWslMode.desc":
		"エージェントを Windows Subsystem for Linux の中で実行します。Codex のようにネイティブ Windows 環境でうまく動かないエージェントに推奨します。",
	"settings.wslDistribution.desc":
		"WSL ディストリビューション名を指定します（空欄の場合はデフォルト）。例：Ubuntu、Debian",
	"settings.debugMode.desc":
		"コンソールにデバッグログを出力します。開発やトラブルシューティングに役立ちます。",
	"settings.apiKey.desc":
		"Gemini API キーです。Google アカウントでログインしない場合に必要です。Obsidian のキーチェーンから選ぶか、新しいシークレットを作成してください。",
	"settings.environmentVariables.desc":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。Vertex AI の認証に必要です。GEMINI_API_KEY は上のフィールドから自動的に取得されます。",
	"settings.authentication.desc":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。特に必要がなければ空欄のままにしてください。",
	"settings.setup.desc":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。OpenCode のプロセスにのみ適用され、モデルのバックエンドには適用されません。たとえばローカルモデルのコンテキスト長は、ここではなく ollama サーバー側で設定します（OLLAMA_CONTEXT_LENGTH）。特に必要がなければ空欄のままにしてください。",
	"settings.setup.desc2":
		"Anthropic API キーです。Anthropic アカウントでログインしない場合に必要です。Obsidian のキーチェーンから選ぶか、新しいシークレットを作成してください。",
	"settings.setup.desc3":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。空欄の場合は引数なしで実行します。",
	"settings.setup.desc4":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。ANTHROPIC_API_KEY は上のフィールドから自動的に取得されます。",
	"settings.setup.desc5":
		"OpenAI API キーです。OpenAI アカウントでログインしない場合に必要です。Obsidian のキーチェーンから選ぶか、新しいシークレットを作成してください。",
	"settings.setup.desc6":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。空欄の場合は引数なしで実行します。",
	"settings.setup.desc7":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。OPENAI_API_KEY は上のフィールドから自動的に取得されます。",
	"settings.displayName.desc2":
		"カスタムエージェントのコマンド名またはパスです。コマンド名だけを入力するとログインシェルが解決します。絶対パスも入力できます。",
	"settings.displayName.desc3":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。空欄の場合は引数なしで実行します。",
	"settings.displayName.desc4":
		"KEY=VALUE のペアを 1 行に 1 つずつ入力してください。（プレーンテキストとして保存されます）",
	"settings.importSettingsFromAnother.desc":
		"他のエージェントプラグイン（例：Agent Client）からエージェント定義、デフォルト設定、API キーを取り込みます。適用前にプレビューを表示します。",
	"settings.path.desc":
		"Gemini CLI のコマンド名またはパスです。「gemini」とだけ入力するとログインシェルが解決します。特定のバージョンを使うには絶対パスを入力してください。",
	"settings.arguments.desc":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。空欄の場合は引数なしで実行します。（現在、Gemini CLI には「--experimental-acp」オプションが必要です。）",
	"settings.authentication.desc2":
		"Kiro CLI はあなたの Kiro アカウントでサインインするため、API キーは不要です。ターミナルで「kiro-cli」を一度実行してサインインしてから、ここで Kiro CLI を選択してください。",
	"settings.path.desc2":
		"kiro-cli のコマンド名またはパスです。「kiro-cli」とだけ入力するとログインシェルが解決します。絶対パスも入力できます（通常は ~/.local/bin/kiro-cli）。",
	"settings.kiroEngine.name": "Kiro CLI エンジン",
	"settings.kiroEngine.desc": "V3 は既定の新しいエンジンです。V2（旧版）は以前のエンジンで、V3 でチャットが始まらない場合に選んでください。--agent、--model、--effort の引数はどちらでも使えます。V3 では Agent Console がチャットごとに渡します。変更後に開始したチャットから適用されます。",
	"settings.kiroEngine.default": "既定（V3）",
	"settings.kiroEngine.v2": "V2（旧版）",
	"settings.kiroEngine.v3": "V3",
	"settings.arguments.desc2":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。Kiro CLI には「acp」サブコマンドが必要です。",
	"settings.setup.desc8":
		"OpenCode はモデルの選択とサインインを自身の設定で管理するため、ここに API キーは不要です。opencode.ai のワンライナーでインストールしてから OpenCode を選択してください。ローカルモデルをオフラインで動かすには、OpenCode 自身の設定で ollama を指定します——OpenCode のセットアップガイドをご覧ください。",
	"settings.path.desc3":
		"opencode のコマンド名またはパスです。「opencode」とだけ入力するとログインシェルが解決します。絶対パスも入力できます（通常は ~/.opencode/bin/opencode）。",
	"settings.arguments.desc3":
		"引数はスペースまたは改行で区切って入力してください。スペースを含む引数は引用符で囲んでください。OpenCode には「acp」サブコマンドが必要です。",
	"settings.setup.desc9": "Antigravity CLI は Google アカウントでサインインします。ターミナルで一度「agy」を実行してサインインしてから、Antigravity CLI を選択してください。このようなアプリでは Google は Gemini API キーの使用を推奨しています。Antigravity CLI のセットアップガイドをご覧ください。",
	"settings.apiKey.name4": "API キー",
	"settings.apiKey.desc4": "任意の Gemini API キー。GEMINI_API_KEY として Antigravity CLI に渡されます。空のままにすると Antigravity のサインインを使います。Obsidian のキーチェーンから選択するか、新しいシークレットを作成してください。",
	"settings.path.name7": "パス",
	"settings.path.desc7": "agy のコマンド名またはパス。「agy」だけを入力するか、自動検出をクリックします。agy が見つからない場合は完全なパスを入力してください。macOS や Linux では「which agy」、Windows では「where.exe agy」を実行します。",
	"settings.arguments.name7": "引数",
	"settings.arguments.desc7": "引数をスペースまたは改行で区切って入力します。スペースを含む引数は引用符で囲んでください。Antigravity CLI には「acp」サブコマンドが必要です。",
	"settings.environmentVariables.name7": "環境変数",
	"settings.environmentVariables.desc7": "KEY=VALUE を 1 行に 1 つずつ入力します。必要な場合以外は空のままにしてください。上で API キーを選択すると、ここで設定した GEMINI_API_KEY より優先されます。",
	"settings.path.desc4":
		"claude-agent-acp のコマンド名またはパスです。「claude-agent-acp」とだけ入力するとログインシェルが解決します。絶対パスも入力できます。",
	"settings.path.desc5":
		"codex-acp のコマンド名またはパスです。「codex-acp」とだけ入力するとログインシェルが解決します。絶対パスも入力できます。",
	"settings.fontSize.desc":
		"チャットメッセージ領域のフォントサイズを調整します（{min}〜{max}px）。",
	"settings.autoDetect.tooltip":
		"`{lookupCmd} {commandName}` を実行してパスを探します",
	"notices.agentIdInUse":
		"エージェント ID「{desired}」はすでに使われているため、「{unique}」に変更しました。",
	"settings.docLink.prefix": "困ったときは",
	"settings.docLink.linkText": "ドキュメント",
	"settings.docLink.suffix": "をご覧ください。",
	"settings.customAgents.emptyState":
		"カスタムエージェントはまだ設定されていません。",
	"settings.language.name": "言語",
	"settings.language.desc":
		"このプラグインのボタン、メニュー、メッセージに使う言語です。「自動」は Obsidian の言語設定に従います。",
	"settings.language.optionAuto": "自動（Obsidian に合わせる）",
	"settings.language.reloadNotice":
		"言語は Obsidian の再読み込み後に切り替わります。",
	"settings.section.obsidianSystemPrompt": "Obsidian システムプロンプト",
	"settings.section.export": "エクスポート",
	"settings.section.advanced": "詳細設定",
	"settings.sidebarSide.optionRight": "右サイドバー",
	"settings.sidebarSide.optionLeft": "左サイドバー",
	"settings.sendMessageShortcut.optionEnter":
		"Enter で送信、Shift+Enter で改行",
	"settings.sendMessageShortcut.optionCmdEnter":
		"Cmd/Ctrl+Enter で送信、Enter で改行",
	"settings.imageLocation.optionObsidian": "Obsidian の添付ファイル設定を使用",
	"settings.imageLocation.optionCustom": "カスタムフォルダに保存",
	"settings.imageLocation.optionBase64": "Base64 で埋め込み（非推奨）",
	"settings.sessionTitle.optionAgentSuggested":
		"最初の返信でエージェントが提案",
	"settings.sessionTitle.optionPromptDerived": "最初のメッセージから生成",
	"settings.sessionTitle.optionAgentTimestamp": "エージェント名とタイムスタンプ",
	"settings.obsidianPrompt.hostIdentity.name":
		"Obsidian で動作中だと伝える",
	"settings.obsidianPrompt.hostIdentity.desc":
		"エージェントに、あなたの Obsidian アプリの中で作業していることを知らせます。",
	"settings.obsidianPrompt.rendering.name": "返信の表示方法を説明する",
	"settings.obsidianPrompt.rendering.desc":
		"リンク、数式、図が正しく表示されるように返信の書式をエージェントに伝え、ノートを書くときに従うべき Obsidian の約束事を知らせます。",
	"settings.obsidianPrompt.workingDirectory.name": "作業フォルダを共有する",
	"settings.obsidianPrompt.workingDirectory.desc":
		"このチャットがどのフォルダで作業しているかをエージェントに伝えます。",
	"settings.obsidianPrompt.vaultCollaboration.name":
		"ノートの操作を許可する",
	"settings.obsidianPrompt.vaultCollaboration.desc":
		"エージェントがノートを読み書きできることを伝えます。チャットが保管庫の中で実行されているときだけ送信されます。",
	"settings.obsidianPrompt.interactiveButtons.name":
		"クリックできる選択肢を提示する",
	"settings.obsidianPrompt.interactiveButtons.desc":
		"エージェントを明確なクリックできる選択肢へ誘導しますが、メッセージごとのトークン使用量が約 3〜6% 増加します。",
	"settings.obsidianPrompt.helperSessions.name": "ヘルパーセッションの使い方を伝える",
	"settings.obsidianPrompt.helperSessions.desc":
		"ヘルパーセッションを開始する価値があるのはどんなときか、どう指示するかをエージェントに伝えます。「Local sessions」がオンのとき、Kiro チャットの最初のメッセージと一緒に送られます（Conductor スキルが提供される場合を除く）。ヘルパーのタブには送られません。",
	"settings.obsidianPrompt.respondInLanguage.name": "自分の言語で返信",
	"settings.obsidianPrompt.respondInLanguage.desc":
		"Agent Console が英語以外のとき、エージェントにあなたの言語で返信し、新しいタブもあなたの言語で名付けるよう求めます。別の言語で書いたり切り替えを頼んだりすれば、それに従います。",
	"settings.obsidianPrompt.previewEmpty":
		"（システムプロンプトは送信されません——エージェントは Obsidian のコンテキストを受け取りません。）",
	"settings.defaultWorkingDirectory.desc":
		"新しいチャットが開始されるディレクトリです。空欄の場合は保管庫のルートを使用します。既存のチャットと復元されたチャットは、それぞれのディレクトリを維持します。",
	"settings.defaultWorkingDirectory.statusVaultRoot":
		"現在：保管庫のルート{root}。",
	"settings.defaultWorkingDirectory.statusInvalid":
		"⚠「{value}」は有効な絶対ディレクトリではありません——新しいチャットは保管庫のルート{root}を使用します。",
	"settings.defaultWorkingDirectory.statusResolved": "解決先：{dir}。",
	"settings.chatFontSize.placeholderCurrent": "{px}（現在の値）",
	"settings.installHint.prefix":
		"未インストールですか？ターミナルで実行してください：",
	"settings.agentWorkingDirectory.desc":
		"このエージェントの新しいチャットが開始されるフォルダです。空欄の場合はグローバルのデフォルト作業ディレクトリ、次に保管庫のルートを使用します。",
	"settings.agentWorkingDirectory.sourceGlobal": "（グローバルのデフォルト）",
	"settings.agentWorkingDirectory.sourceVaultRoot": "（保管庫のルート）",
	"settings.agentWorkingDirectory.statusCurrent": "現在：{dir}{label}。",
	"settings.agentWorkingDirectory.statusInvalid":
		"⚠「{value}」は有効な絶対ディレクトリではありません——{dir} を使用します。",
	"settings.agentWorkingDirectory.statusResolved": "解決先：{dir}。",
	"settings.defaultWorkingDirectory.pickerTitle":
		"デフォルトの作業ディレクトリを選択",
	"settings.workingDirectory.pickerTitle": "作業ディレクトリを選択",
	"settings.customAgents.defaultName": "カスタムエージェント",
	// --- Phase 2: notices ---
	"notices.quickPromptCollided":
		"[Agent Console] 同じ名前のクイックプロンプトが既にあるため、「{basename}」として保存しました。",
	"notices.quickPromptCreated":
		"[Agent Console] クイックプロンプト「{basename}」を作成しました。",
	"notices.quickPromptCreateFailed":
		"[Agent Console] クイックプロンプトを作成できませんでした — コンソールを確認してください。",
	"notices.quickPromptNoteNotFound":
		"[Agent Console] 「{label}」を開けませんでした — ノートが見つかりません。",
	"notices.promptTextCopied": "[Agent Console] プロンプトのテキストをコピーしました。",
	"notices.promptTextCopyFailed":
		"[Agent Console] プロンプトのテキストをコピーできませんでした — コンソールを確認してください。",
	"notices.quickPromptRenameFailed":
		"[Agent Console] クイックプロンプトの名前を変更できませんでした — コンソールを確認してください。",
	"notices.noQuickPromptsFound":
		"[Agent Console] クイックプロンプトが見つかりません。「{folder}」フォルダーに Markdown ノートを追加してください。",
	"notices.noChatTabsOpen": "[Agent Console] 開いているチャットタブがありません",
	"notices.noPromptToBroadcast":
		"[Agent Console] ブロードキャストするプロンプトがありません",
	"notices.noOtherTabsToBroadcast":
		"[Agent Console] ブロードキャスト先の他のチャットタブがありません",
	"notices.broadcastSkipNote":
		"（{count} 件スキップ — 送信待ちのメッセージあり）",
	"notices.promptBroadcast":
		"[Agent Console] {count} 個のタブにプロンプトをブロードキャストしました{skipNote}",
	"notices.noTabsReadyToSend": "[Agent Console] 送信できるタブがありません",
	"notices.sentInTabs":
		"[Agent Console] {count} 個のタブで送信しました{skipNote}",
	"notices.cancelBroadcast":
		"[Agent Console] {count} 個のタブにキャンセルをブロードキャストしました",
	"notices.contextStripMigration":
		"Agent Console: アクティブなノートはチャットに追従しなくなりました。新しいコンテキストストリップでノートをコンテキストに固定してください。",
	"notices.importSettingsFound":
		"Agent Console: {plugin} の設定が見つかりました — クリックしてインポートします。",
	"notices.apiKeyMigrated":
		"[Agent Console] {agent} の API キーを Obsidian のキーチェーンに「{secretId}」として移行しました。",
	"notices.apiKeyMigratedFallback":
		"[Agent Console] 「{defaultId}」は既に使用されていたため、{agent} の API キーを「{fallbackId}」として移行しました。Obsidian のキーチェーン設定で名前を変更できます。",
	"notices.updateAvailable": "[Agent Console] アップデートがあります: v{version}",
	"notices.chatExported": "[Agent Console] チャットを {path} に書き出しました",
	"notices.chatExportFailed": "[Agent Console] チャットの書き出しに失敗しました",
	"notices.alreadyNewSession": "[Agent Console] 既に新しいセッションです",
	"notices.newSessionFailed":
		"[Agent Console] 新しいセッションを作成できませんでした",
	"notices.savedModelUnavailable": "[Agent Console] 保存したモデル（{model}）は利用できなくなったため、このチャットでは {fallback} を使います。",
	"notices.noMessagesToExport": "[Agent Console] 書き出すメッセージがありません",
	"notices.sessionRestartedFresh":
		"[Agent Console] セッションを最初からやり直しました",
	"notices.sessionReloading": "[Agent Console] セッションを再読み込み中…",
	"notices.sessionReloaded": "[Agent Console] セッションを再読み込みしました",
	"notices.sessionReloadedFresh":
		"[Agent Console] このエージェントは再開に対応していないため、新しいセッションとして再読み込みしました（表示中の履歴はローカルのものです）",
	"notices.sessionReloadFailed":
		"[Agent Console] セッションの再読み込みに失敗しました",
	"notices.invalidWorkingDirectory":
		"Agent Console: 設定された作業ディレクトリが有効な絶対パスではありません。新しいチャットを {dir} で開始しました。",
	"notices.newChatStartedIn":
		"Agent Console: 新しいチャットを {dir} で開始しました",
	"notices.contextNoteDeleted":
		"[Agent Console] コンテキストノート「{name}」が削除されたため、チャットのコンテキストから取り除きました。",
	"notices.noActivePermissionRequest":
		"[Agent Console] 処理待ちの権限リクエストはありません",
	"notices.maxAttachments": "[Agent Console] 添付できるのは最大 {count} 件です",
	"notices.imageTooLarge":
		"[Agent Console] 画像が大きすぎます（最大 {size}MB）",
	"notices.imageAttachFailed": "[Agent Console] 画像を添付できませんでした",
	"notices.filePathUndetermined":
		"[Agent Console] ファイルパスを特定できませんでした",
	"notices.imagePasteConnecting":
		"[Agent Console] エージェントに接続中です – 少し待ってから画像を貼り付け直してください。",
	"notices.imageAttachConnecting":
		"[Agent Console] エージェントに接続中です – 少し待ってから画像を添付し直してください。",
	"notices.imagePasteUnsupported":
		"[Agent Console] このエージェントは画像の貼り付けに対応していません。ドラッグ＆ドロップをお試しください。",
	"notices.tabRestoreCorrupted":
		"以前のタブを復元できませんでした — 保存された状態が壊れています。",
	"notices.viewDetails": "詳細を表示",
	"notices.noRecentlyClosedSession": "再び開ける最近閉じたセッションがありません",
	"notices.chatLinkSendFirst": "[Agent Console] このチャットのリンクを取得するには、先にメッセージを送信してください。",
	"notices.chatLinkCopied": "[Agent Console] チャットのリンクをコピーしました。",
	"notices.chatLinkCopyFailed": "[Agent Console] チャットのリンクをコピーできませんでした。",
	"notices.chatLinkMissing": "このチャットはこの保管庫の履歴にありません。削除された可能性があります。",
	"notices.chatLinkPanelFailed": "チャットパネルを開けませんでした。もう一度リンクを開いてください。",
	"notices.duplicateTabName": "[Agent Console] 同じ名前のタブが既にあります",
	"notices.sessionRestoreFailed": "[Agent Console] セッションを復元できませんでした",
	"notices.sessionForkFailed": "[Agent Console] セッションを分岐できませんでした",
	"notices.sessionDeleted": "[Agent Console] セッションを削除しました",
	"notices.sessionDeleteFailed": "[Agent Console] セッションを削除できませんでした",
	"notices.titleUpdated": "[Agent Console] タイトルを更新しました",
	"notices.titleUpdateFailed": "[Agent Console] タイトルを更新できませんでした",
	"notices.titleEmpty": "タイトルは空にできません",
	"notices.settingsImported":
		"Agent Console: {source} から設定をインポートしました。{relinkMsg}",
	"notices.settingsImportedRelink":
		" 設定で {count} 件の API キーを再リンクしてください。",
	"notices.settingsImportFailed":
		"Agent Console: インポートに失敗しました。{error}",
	"notices.mcpSignInLinkCopied": "「{server}」のサインインリンクをコピーしました",
	"notices.mcpNeedsSignInTitle":
		"MCP サーバー「{server}」はサインインが必要です",
	"notices.mcpOpensHost": "{host} を開きます",
	"notices.mcpSignIn": "サインイン",
	"notices.mcpCopyLink": "リンクをコピー",
	"notices.mcpMoreWaiting": "この後 {count} 件が待機中: {names}",
	"notices.noActiveNoteToGrab":
		"[Agent Console] 取り込めるアクティブなノートがありません",
	"notices.removedFromContext":
		"[Agent Console] 「{name}」をコンテキストから取り除きました",
	"notices.contextFull":
		"[Agent Console] コンテキストが上限です（ノート {max} 件）— 1 件取り除いてから追加してください",
	"notices.addedToContext":
		"[Agent Console] 「{name}」をコンテキストに追加しました",
	"notices.viewRegistrationConflict":
		"別のプラグインが同じビューを使用しているため、Agent Console のパネルを開けません。どちらかのプラグインを無効にして Obsidian を再読み込みしてください。",
	"notices.partialLoad":
		"Agent Console は読み込まれましたが、次の部分が利用できません: {parts}。Obsidian を再読み込みしてください。繰り返す場合は、他のプラグインと競合している可能性があります。",
	"notices.cantSendNow":
		"今は送信できません — エージェントが待機中になってからお試しください。",
	"notices.unknownError": "不明なエラー",
	// --- Phase 2: modals ---
	"modals.common.cancel": "キャンセル",
	"modals.common.close": "閉じる",
	"modals.renamePrompt.title": "クイックプロンプトの名前を変更",
	"modals.renamePrompt.confirm": "名前を変更",
	"modals.agentPicker.placeholder": "新しいチャットで使うエージェントを選択",
	"modals.confirmClose.title": "Agent Console を閉じますか？",
	"modals.confirmClose.body":
		"{count} 件のチャットが開いています。このパネルを閉じるとすべて閉じられます。",
	"modals.confirmClose.hint":
		"閉じたチャットはセッション履歴から再び開けます。",
	"modals.confirmClose.confirm": "パネルを閉じる",
	"modals.confirmBulkClose.title": "{count} 件のチャットを閉じますか？",
	"modals.confirmBulkClose.bodyOthers": "「{label}」以外のすべてのチャットを閉じます。",
	"modals.confirmBulkClose.bodyRight": "「{label}」の右にある {count} 件のチャットを閉じます。",
	"modals.confirmBulkClose.bodyBelow": "「{label}」の下にある {count} 件のチャットを閉じます。",
	"modals.confirmBulkClose.hintReopenable": "このうち {reopenable} 件は「閉じたセッションタブを再度開く」でまとめて戻せます。このパネルを閉じるか Obsidian を再読み込みすると戻せなくなります。保存されたチャットはすべてセッション履歴に残ります。",
	"modals.confirmBulkClose.hintHistoryOnly": "保存されたチャットはすべてセッション履歴に残ります。",
	"modals.confirmBulkClose.confirm": "{count} 件のチャットを閉じる",
	"modals.quickPromptFolder.title": "クイックプロンプトの保存先は？",
	"modals.quickPromptFolder.body":
		"クイックプロンプトのノートを保存するフォルダーを選んでください。ここに保存されるので、後から探して編集できます — 設定でいつでも変更できます。",
	"modals.quickPromptFolder.confirm": "このフォルダーを使う",
	"modals.importSettings.title": "設定をインポート",
	"modals.importSettings.searching": "インポートできる設定を探しています…",
	"modals.importSettings.noneFound":
		"対応プラグインからインポートできる設定が見つかりませんでした。",
	"modals.importSettings.found":
		"{source} が見つかりました。そのエージェント構成を Agent Console にインポートしますか？",
	"modals.importSettings.defaultCommand": "（既定のコマンド）",
	"modals.importSettings.keyPorted": "キー移行済み",
	"modals.importSettings.keyMigrated": "キー移動済み",
	"modals.importSettings.needsRelink": "再リンクが必要",
	"modals.importSettings.keyKept": "現在のキーを維持",
	"modals.importSettings.defaultAgentWithCustom":
		"既定のエージェント: {agent} · カスタムエージェント {count} 件",
	"modals.importSettings.defaultAgent": "既定のエージェント: {agent}",
	"modals.importSettings.relinkWarning":
		"{count} 件の API キーは自動では移行できません — インポート後に設定で再リンクしてください。",
	"modals.importSettings.confirm": "インポート",
	"modals.mcpAuth.placeholder": "MCP サーバーを再認証…",
	"modals.mcpAuth.instructionOpen": "サインインページを開く",
	"modals.mcpAuth.instructionCopy": "リンクをコピー",
	"modals.mcpAuth.instructionDismiss": "閉じる",
	"modals.mcpAuth.needsSignIn": "{server} – サインインが必要",
	"modals.mcpAuth.opensWaiting": "{host} を開きます · {when} から待機中",
	"modals.mcpAuth.waitingSince": "{when} から待機中",
	"modals.mcpAuth.emptyTitle": "待機中のサインインリクエストはありません",
	"modals.mcpAuth.emptyBody":
		"MCP サーバーがサインインを求めるのはエージェントの起動中だけです。セッションを再起動して再確認してください – サーバーのサインインが期限切れの場合、新しいリクエストが表示されます。",
	"modals.mcpAuth.emptyWarning":
		"再起動すると、このタブでエージェントが実行中の処理は中断されます。",
	"modals.mcpAuth.restartSession": "セッションを再起動",
	"modals.changeDirectory.title": "ディレクトリで新しいチャット",
	"modals.changeDirectory.body":
		"指定したディレクトリでエージェントが作業する新しいチャットセッションを開始します。",
	"modals.changeDirectory.browse": "参照…",
	"modals.changeDirectory.start": "開始",
	"modals.corruptionRecovery.title": "タブ状態の破損",
	"modals.corruptionRecovery.body":
		"保存されたタブの状態を復元できませんでした。手動で確認できるよう、元のデータを以下に表示します。",
	"modals.corruptionRecovery.retry": "復元を再試行",
	"modals.corruptionRecovery.discard": "保存された状態を破棄",
	"modals.confirmReset.title": "Obsidian システムプロンプトをリセットしますか？",
	"modals.confirmReset.body":
		"すべてのスイッチがオンに戻り、ボールトのコンテキストと手動で編集したプロンプトが消去されます。",
	"modals.confirmReset.warning": "この操作は取り消せません。",
	"modals.confirmReset.confirm": "既定値にリセット",
	"modals.sessionIntent.agentFallback": "新しいエージェント",
	"modals.sessionIntent.switchTitle": "{agent} に切り替えますか？",
	"modals.sessionIntent.switchBody":
		"{agent} に切り替えると新しいチャットが始まります。これまでのメッセージを {agent} に渡して文脈を引き継ぎますが、前のエージェントのツールや作業記憶は引き継がれません。\n\n現在の会話は履歴に保存されます。",
	"modals.sessionIntent.switchConfirm": "メッセージを引き継いで切り替え",
	"modals.sessionIntent.newChatTitle": "新しいチャットを始めますか？",
	"modals.sessionIntent.newChatBody": "現在の会話は履歴に保存されます。",
	"modals.sessionIntent.newChatConfirm": "新しいチャット",
	"modals.sessionIntent.reloadTitle": "{agent} を再読み込みしますか？",
	"modals.sessionIntent.reloadBody":
		"会話を最初からやり直します。現在の会話は履歴に保存されます。",
	"modals.sessionIntent.reloadConfirm": "再読み込み",
	"modals.helperStop.title": "ヘルパーセッションを停止しますか？",
	"modals.helperStop.confirm": "停止する",
	"modals.helperStop.line_one": "1 件のヘルパーセッションがまだ作業中です。この操作で停止します。",
	"modals.helperStop.line_other": "{count} 件のヘルパーセッションがまだ作業中です。この操作で停止します。",
	"modals.helperStop.closeTabTitle": "このチャットを閉じますか？",
	"modals.helperStop.closeTabConfirm": "閉じる",
	"modals.helperStop.closeChatsTitle": "これらのチャットを閉じますか？",
	"modals.helperStop.closeTabLine_one": "1 件のヘルパーセッションがまだ作業中です。このタブを閉じると停止します。",
	"modals.helperStop.closeTabLine_other": "{count} 件のヘルパーセッションがまだ作業中です。このタブを閉じると停止します。",
	"modals.helperStop.closeChatsLine_one": "1 件のヘルパーセッションがまだ作業中です。これらのチャットを閉じると停止します。",
	"modals.helperStop.closeChatsLine_other": "{count} 件のヘルパーセッションがまだ作業中です。これらのチャットを閉じると停止します。",
	"chat.messages.chatQueueDropped": "このターンの以前の更新 {count} 件は保持されませんでした。",
	"chat.messages.sessionWorkingHere": "セッション {name} がこのタブの Kiro プロセスで作業中です。",
	"chat.messages.sessionWasWorkingHere": "セッション {name} はこのタブの Kiro プロセスで作業していました。",
	"chat.messages.sessionWorkingStopped": "セッション {name} が停止しました。",
	"chat.messages.sessionWorkingFinished": "セッション {name} がターンを終えました。",
	"chat.messages.sessionWorkingEnded": "セッション {name} のターンが終了しました。",
	"chat.messages.sessionWorkingError": "セッション {name} がエラーで停止しました。",
	"chat.messages.sessionWorkingProcessEnded": "このタブの Kiro プロセスが終了したため、セッション {name} が停止しました。",
	"chat.messages.helperNoReply.endTurn": "{title} はメッセージを送らずにターンを終えました。",
	"chat.messages.helperNoReply.cancelled": "{title} はメッセージを送らずに停止しました。",
	"chat.messages.helperNoReply.maxTokens": "{title} はメッセージを送らずに出力上限に達しました。",
	"chat.messages.helperNoReply.maxTurnRequests": "{title} はメッセージを送らずにステップ上限に達しました。",
	"chat.messages.helperNoReply.refusal": "{title} は拒否し、メッセージを送らずにターンを終えました。",
	"chat.messages.helperNoReply.error": "{title} はメッセージを送らずにターンを終えました（エラー）。",
	"chat.messages.nowRunsIn": "このチャットは {parent} の Kiro プロセスで実行されるようになりました。",
	"chat.messages.runsInStopped":
		"{parent} のタブが、このチャットが実行されていた Kiro プロセスを停止しました。メッセージを送るとここで続けられます。",
	"chat.messages.runsInExited":
		"このチャットが実行されていた {parent} の Kiro プロセスが終了しました。メッセージを送るとここで続けられます。",
	"settings.helperTabLimit.name": "同時に作業できるヘルパーの最大数",
	"settings.helperTabLimit.desc":
		"1 つの Kiro プロセスで同時に作業中または開始中にできるヘルパーセッションの数。上限に達すると、Agent Console は追加の開始リクエストを拒否し、チャットにその旨を表示します。",
	"settings.helperTabLimit.unlimited": "無制限",
	"chat.messages.helpersStoppedHere_one": "1 件のヘルパーセッションを停止しました。",
	"chat.messages.helpersStoppedHere_other": "{count} 件のヘルパーセッションを停止しました。",
	"modals.deleteSession.title": "セッションを削除しますか？",
	"modals.deleteSession.body": "「{title}」を削除してもよろしいですか？",
	"modals.deleteSession.hint":
		"このプラグインからセッションが取り除かれるだけです。セッションのデータはエージェント側に残ります。",
	"modals.deleteSession.confirm": "削除",
	"modals.editTitle.title": "セッションタイトルを編集",
	"modals.editTitle.save": "保存",
	"modals.sessionHistory.title": "セッション履歴",

	// ---- Phase 3: commands ----
	"commands.openChat": "チャットを開く",
	"commands.focusNextView": "次のチャットビューへ移動",
	"commands.focusPreviousView": "前のチャットビューへ移動",
	"commands.closeSessionTab": "セッションタブを閉じる",
	"commands.nextSessionTab": "次のセッションタブ",
	"commands.previousSessionTab": "前のセッションタブ",
	"commands.showTabList": "タブ一覧を表示",
	"commands.reopenClosedTab": "閉じたセッションタブを再度開く",
	"commands.openSessionHistory": "セッション履歴を開く",
	"commands.openNewView": "新しいビューを開く",
	"commands.importSettings": "他のエージェントプラグインから設定をインポート",
	"commands.quickPromptsSearch": "クイックプロンプト: 検索",
	"commands.quickPromptsNew": "クイックプロンプト: 新規プロンプト",
	"commands.quickPromptsSaveComposer":
		"クイックプロンプト: 入力欄の内容をプロンプトとして保存",
	"commands.newChatWithAgent": "エージェントを選んで新しいチャット…",
	"commands.approvePermission": "保留中の権限を承認",
	"commands.rejectPermission": "保留中の権限を拒否",
	"commands.toggleActiveNote": "アクティブノートをコンテキストに追加/削除",
	"commands.newChat": "新しいチャット",
	"commands.cancelMessage": "現在のメッセージをキャンセル",
	"commands.exportChat": "チャットをエクスポート",
	"commands.reloadSession": "セッションを再読み込み",
	"commands.restartSessionFresh": "セッションを最初からやり直す",
	"commands.reauthMcp": "MCP サーバーを再認証",
	"commands.broadcastPrompt": "プロンプトを一斉送信",
	"commands.broadcastSend": "全タブで送信",
	"commands.broadcastCancel": "全タブでキャンセル",
	// ---- Phase 3: chat header ----
	"chat.header.connecting": "接続中…",
	"chat.header.updatePill": "更新",
	"chat.header.updateTooltip":
		"更新 — プラグインの更新があります！コミュニティプラグインを開いて Agent Console を更新",
	"chat.header.reloadTooltip":
		"再読み込み — セッションを再開し会話を保持します。Shift クリック: 最初からやり直し — 新しいセッションで会話をクリアします。",
	"chat.header.sessionHistory": "セッション履歴",
	"chat.header.exportTooltip": "チャットを Markdown にエクスポート",
	"chat.header.more": "その他",
	"chat.header.tooltipAgentNotLoaded": "{requested} を読み込めなかったため、代わりに {running} が動作しています",
	"chat.header.tooltipAgentSwitched": "実行中: {running}（入力欄で切り替え）",
	"chat.header.tooltipChat": "チャット: {value}",
	"chat.header.tooltipAgent": "エージェント: {value}",
	"chat.header.tooltipEngine": "エンジン: {value}",
	"chat.header.engineKiroCli": "Kiro CLI {engine}",
	"chat.header.engineKiroOldCli": "Kiro CLI V2 – V3 を使うには Kiro CLI を更新してください",
	"chat.kiroUpdateTip.title": "このチャットは Kiro CLI V2 で動作しています",
	"chat.kiroUpdateTip.body": "お使いの Kiro CLI には V3 エンジンがないため、ここでは {agent} が V2 で動作しています。V3 を使うには {command} を実行してください：",
	"chat.kiroUpdateTip.benefitAgents": "V3 向けに作られたエージェントが、設定どおりに読み込まれます。",
	"chat.kiroUpdateTip.benefitHooks": "エージェントのフックがこれらのチャットで実行されます。",
	"chat.kiroUpdateTip.benefitMcp": "サインインが必要な MCP サーバーを、チャット内でそのままサインインできます。",
	"chat.kiroUpdateTip.benefitNewChat": "同じタブで新しいチャットを Kiro を再起動せずに始められ、AI による名前の変更も使えます。",
	"chat.kiroUpdateTip.benefitAlwaysAllow": "「常に許可」の選択をこの保管庫に記憶できます。",
	"chat.kiroUpdateTip.dismiss": "OK",
	"chat.header.tooltipModel": "モデル: {value}",
	"chat.header.tooltipEffort": "推論の深さ: {value}",
	"chat.header.tooltipMode": "モード: {value}",
	"chat.header.tooltipFolder": "フォルダ: {value}",
	// ---- Phase 3: more-menu + tab bar ----
	"chat.menu.switchAgent": "エージェントを切り替え",
	"chat.menu.newChatWith": "新しいチャットを開始",
	"chat.menu.opensNewTab": "新しいタブで開きます",
	"chat.menu.openNewView": "新しいビューを開く",
	"chat.menu.newChatInDirectory": "ディレクトリで新しいチャット…",
	"chat.menu.pluginSettings": "プラグイン設定",
	"chat.tabBar.rename": "名前を変更",
	"chat.tabBar.copyChatLink": "チャットのリンクをコピー",
	"chat.tabBar.close": "閉じる",
	"chat.tabBar.closeOthers": "他のタブを閉じる",
	"chat.tabBar.closeToRight": "右側のタブを閉じる",
	"chat.tabBar.closeTab": "タブを閉じる",
	"chat.tabBar.newSessionTab": "新しいセッションタブ",
	"chat.tabBar.tabList": "タブ一覧",
	// ---- Searchable tab list ----
	"chat.tabList.searchPlaceholder": "タブを検索",
	"chat.tabList.empty": "一致するタブはありません",
	"chat.tabList.sort.activityDesc": "最終アクティビティ（新しい順）",
	"chat.tabList.sort.activityAsc": "最終アクティビティ（古い順）",
	"chat.tabList.sort.tabOrder": "タブの順序",
	"chat.tabList.sort.status": "状態（対応が必要なものを先に）",
	"chat.tabList.sort.titleAsc": "タイトル（A→Z）",
	"chat.tabList.sort.titleDesc": "タイトル（Z→A）",
	"chat.tabList.sortTooltip.activityDesc": "並べ替え: 最終アクティビティ、新しい順",
	"chat.tabList.sortTooltip.activityAsc": "並べ替え: 最終アクティビティ、古い順",
	"chat.tabList.sortTooltip.tabOrder": "並べ替え: タブの順序",
	"chat.tabList.sortTooltip.status": "並べ替え: 状態、対応が必要なものを先に",
	"chat.tabList.sortTooltip.titleAsc": "並べ替え: タイトル、A→Z",
	"chat.tabList.sortTooltip.titleDesc": "並べ替え: タイトル、Z→A",
	"chat.tabList.closeTab": "タブを閉じる",
	"chat.tabList.close": "閉じる",
	"chat.tabList.ago.now": "今",
	"chat.tabList.ago.m": "{n}分",
	"chat.tabList.ago.h": "{n}時間",
	"chat.tabList.ago.d": "{n}日",
	"chat.tabList.ago.w": "{n}週",
	"chat.tabList.ago.mo": "{n}か月",
	// ---- Phase 3: tab labels ----
	"chat.tabs.forkPrefix": "フォーク: {label}",
	"chat.tabs.sessionFallback": "セッション",
	"chat.tabs.chatFallback": "チャット",
	"chat.tabs.defaultAgentSuffix": "{name}（デフォルト）",
	// ---- Phase 3: composer + toolbar ----
	"notices.pasteAndSend.noText": "[Agent Console] クリップボードに送信できるテキストがありません。",
	"notices.pasteAndSend.readFailed": "[Agent Console] クリップボードを読み取れませんでした。",
	"notices.pasteAndSend.locked": "[Agent Console] 貼り付けていません。このチャットには保留中のメッセージがあります。先に完了するか、取り消してください。",
	"notices.pasteAndSend.setup": "[Agent Console] 送信する前にエージェントを設定してください。",
	"notices.pasteAndSend.notSent": "[Agent Console] メッセージ欄に貼り付けましたが、送信していません。このチャットは現在送信できません。",
	"chat.composer.menu.lookUp": "「{selection}」を調べる",
	"chat.composer.menu.cut": "切り取り",
	"chat.composer.menu.copy": "コピー",
	"chat.composer.menu.paste": "貼り付け",
	"chat.composer.menu.pasteAsPlainText": "プレーンテキストとして貼り付け",
	"chat.composer.menu.pasteAndSend": "貼り付けて送信",
	"chat.composer.queuedLocked":
		"待機中のメッセージ（ロック中）— 変更するには「編集」を使ってください",
	"chat.composer.sendNow": "今すぐ送信",
	"chat.composer.sendNowReason": "現在の返信を止めて、このメッセージを送信します（{key}）",
	"chat.composer.configOptionReason": "{name}：{description}",
	"chat.composer.edit": "編集",
	"chat.composer.delete": "削除",
	"chat.composer.mode": "モード",
	"chat.composer.model": "モデル",
	"chat.composer.selectMode": "モードを選択",
	"chat.composer.selectModel": "モデルを選択",
	"chat.composer.stopGeneration": "生成を停止",
	"chat.readOnlyTab.workingNoStop": "このサブエージェントはメッセージを受け付けず、停止もできません。",
	"chat.readOnlyTab.stopSubagent": "サブエージェントを停止",
	"chat.readOnlyTab.stopUnavailable": "このサブエージェントは停止できません",
	"chat.readOnlyTab.sendOff": "サブエージェントのタブでは送信できません",
	"chat.composer.sendMessage": "メッセージを送信",
	"chat.composer.sendToConnect": "送信して接続",
	"chat.composer.retrySend": "再接続して送信",
	"chat.composer.connecting": "接続中...",
	"chat.composer.usageTokens": "{used} / {size} トークン",
	"chat.composer.placeholder":
		"{agent} にメッセージ - @ でノートを参照{commands}、! でクイックプロンプト",
	"chat.composer.placeholderCommands": "、/ でコマンド",
	"chat.composer.placeholderStreaming":
		"メッセージを待機列へ – Enter を押すと {agent} の完了後に送信されます",
	"chat.composer.placeholderQueueSteer":
		"{queueKey} で待機列へ · {steerKey} で今すぐ送信",
	"chat.composer.queuedBannerReady": "待機中 — {agent} の完了後に送信されます",
	"chat.composer.queuedBannerGone": "送信されていません。このセッションは {agent} にはもうありません。",
	"chat.composer.queuedBannerFailed": "接続できませんでした — 編集してから送信で再試行",
	"chat.composer.queuedBannerWaiting": "待機中 — 準備でき次第送信されます",
	// ---- Phase 3: message list + landing ----
	"chat.messages.sending": "送信中…",
	"chat.activity.waitingOnYou": "あなたの応答を待っています",
	// Chat Timestamps: durations, short ages, the live line and tool-row times.
	"chat.age.seconds": "{count}秒前",
	"chat.age.minutes": "{count}分前",
	"chat.age.hours": "{count}時間前",
	"chat.activity.working": "作業中 {elapsed} · 最終更新 {age}",
	"chat.activity.workingNoUpdate": "作業中 {elapsed} · まだ更新なし",
	"chat.activity.runningFacts": "· {elapsed}",
	"chat.activity.runningFactsWithUpdate": "· {elapsed} · 最終更新 {age}",
	"chat.toolCall.rowOutput": "{elapsed} · 出力 {age}",
	"chat.toolCall.rowNoOutput": "{elapsed} · まだ出力なし",
	"chat.toolCall.rowExited": "{elapsed} · 終了 {age}",
	"chat.toolCall.stopped": "停止",
	"chat.toolCall.openAtTurnEnd": "ターン終了時に開いたまま",
	"chat.toolCall.withDuration": "{label} · {duration}",
	"chat.toolCall.timeRange": "{start}～{end}",
	"chat.toolCall.ariaRan": "{duration} 実行、{range}。",
	"chat.toolCall.ariaFailed": "失敗、{duration}、{range}。",
	"chat.toolCall.ariaRunningSince": "{time} から開いています。",
	"chat.toolCall.ariaInterrupted": "{label}、{duration}。",
	"chat.toolCall.ariaInterruptedNoTime": "{label}。",
	"chat.stamp.stopped": "停止 {time}",
	"chat.stamp.failed": "失敗 {time}",
	"chat.stamp.withDuration": "{stamp} · {duration}",
	"chat.duration.seconds": "{seconds}秒",
	"chat.duration.minutes": "{minutes}分",
	"chat.duration.minutesSeconds": "{minutes}分{seconds}秒",
	"chat.duration.hours": "{hours}時間",
	"chat.duration.hoursMinutes": "{hours}時間{minutes}分",
	"chat.messages.restoringSession": "セッションを復元中...",
	"chat.messages.connectingTo": "{agent} に接続中...",
	"chat.messages.sendToConnectTo":
		"メッセージを送信して {agent} に接続しましょう...",
	"chat.messages.startConversation": "{agent} と会話を始めましょう...",
	"chat.messages.copyMessage": "メッセージをコピー",
	"chat.messages.attachedImage": "添付画像",
	"chat.messages.unsupportedContent": "サポートされていないコンテンツ形式",
	// First-run card (design C)
	"firstRun.notSetUp.title": "{target} はセットアップされていません",
	"firstRun.notSetUp.body": "Agent Console がこのコンピューターで {agent} を見つけました。",
	"firstRun.chatWith": "{agent} とチャット",
	"firstRun.setUp.title": "{agent} をセットアップ",
	"firstRun.useAnother": "別のエージェントを使う",
	"firstRun.back": "戻る",
	"firstRun.redetect": "再検出",
	"firstRun.openSettings": "設定を開く",
	"firstRun.copyCommand": "コマンドをコピー",
	"firstRun.tryAnyway": "それでも {agent} を起動してみる",
	"firstRun.pathMissing.title": "{agent} が設定の場所にありません",
	"firstRun.pathMissing.bodyDefault": "Agent Console は {path} を見つけられません。デフォルトのコマンドは見つかりました。",
	"firstRun.pathMissing.body": "Agent Console は {path} を見つけられません。",
	"firstRun.useDefault": "デフォルトのコマンドを使う",
	"firstRun.cliFound.body": "Agent Console が {cli} コマンドを見つけました。チャットするにはコネクタを追加してください。",
	"firstRun.addConnector": "コネクタを追加",
	"firstRun.install.title": "エージェントをインストールして始めましょう",
	"firstRun.install.body": "{agent} はワンステップでインストールできます。",
	"firstRun.installAgent": "{agent} をインストール",
	"firstRun.guide.body": "{agent} はウェブサイトからインストールします。インストール後に戻って再検出を押してください。",
	"firstRun.openGuide": "セットアップガイドを開く",
	"firstRun.busy.addConnector": "コネクタを追加中…",
	"firstRun.busy.install": "インストール中…",
	"firstRun.busy.useDefault": "保存中…",
	"firstRun.checkingSetup.addConnector": "コネクタを追加しました。Agent Console が接続できるか確認しています…",
	"firstRun.checkingSetup.install": "インストールが完了しました。Agent Console が {agent} に接続できるか確認しています…",
	"firstRun.checkingSetup.useDefault": "設定を保存しました。Agent Console が {agent} に接続できるか確認しています…",
	"firstRun.checkingSetup.button": "確認中…",
	"firstRun.unreachable.title": "まだ {agent} に接続できません",
	"firstRun.unreachable.addConnector": "コネクタはインストールされましたが、Agent Console は {command} を見つけられません。",
	"firstRun.unreachable.install": "インストールは完了しましたが、Agent Console は {command} を見つけられません。",
	"firstRun.unreachable.useDefault": "Agent Console は {command} を見つけられません。",
	"firstRun.unreachable.noCommand": "設定に {agent} のコマンドが指定されていません。",
	"firstRun.checking.title": "エージェントを探しています…",
	"firstRun.choose.body": "チャットするエージェントを選んでください。",
	"firstRun.focus.title": "{agent} を使う",
	"firstRun.fact.found": "見つかりました",
	"firstRun.fact.cliFound": "{cli} コマンドが見つかりました",
	"firstRun.fact.pathMissing": "設定の場所にありません",
	"firstRun.fact.oneStep": "ワンステップでインストール",
	"firstRun.fact.website": "ウェブサイトからインストール",
	"firstRun.notice.defaultAgent": "{agent} がデフォルトのエージェントになりました。設定で変更できます。",
	"firstRun.copied": "コピーしました",
	"firstRun.placeholder": "エージェントの設定を完了するとチャットできます",
	"chat.landing.zeroTab":
		"開いているチャットがありません。下に入力して新しく始めましょう。",
	"chat.landing.newChatWithAgent": "エージェントと新しいチャット",
	"chat.landing.openSessionHistory": "セッション履歴を開く",
	// ---- Phase 3: context strip ----
	"chat.contextStrip.noActiveNote": "ピン留めできるアクティブノートがありません",
	"chat.contextStrip.alreadyInContext": "{name} はすでにコンテキストにあります",
	"chat.contextStrip.maxNotes":
		"コンテキストノートは最大 8 件です。1 件削除してから追加してください。",
	"chat.contextStrip.pin": "ピン留め: {name}",
	"chat.contextStrip.removeNote": "ノートをコンテキストから削除",
	"chat.contextStrip.dontAddActiveNote":
		"このチャットのコンテキストにアクティブノートを追加しない",
	// ---- Phase 3: session history ----
	"chat.history.justNow": "たった今",
	"chat.history.minutesAgo_one": "1 分前",
	"chat.history.minutesAgo_other": "{count} 分前",
	"chat.history.hoursAgo_one": "1 時間前",
	"chat.history.hoursAgo_other": "{count} 時間前",
	"chat.history.daysAgo": "{count} 日前",
	"chat.history.yesterday": "昨日",
	"chat.history.weeksAgo_one": "1 週間前",
	"chat.history.weeksAgo_other": "{count} 週間前",
	"chat.history.monthsAgo_one": "1 か月前",
	"chat.history.monthsAgo_other": "{count} か月前",
	"chat.history.yearsAgo_one": "1 年前",
	"chat.history.yearsAgo_other": "{count} 年前",
	"chat.history.editTitle": "セッションタイトルを編集",
	"chat.history.restoreSession": "セッションを復元",
	"chat.history.forkSession": "セッションを新しいタブにフォーク",
	"chat.history.deleteSession": "セッションを削除",
	"chat.history.restore": "復元",
	"chat.history.retry": "再試行",
	"chat.history.local": "ローカル",
	"chat.history.agentBadge": "エージェント: {label}",
	"chat.history.synced": "{when}に同期",
	"chat.history.notSynced": "まだ同期されていません",
	"chat.history.reconnectRefresh":
		"メッセージを送信して再接続・更新してください",
	"chat.history.sendToConnect": "メッセージを送信して接続してください",
	"chat.history.untitled": "無題のセッション",
	"chat.history.noRestoreSupport":
		"このエージェントはセッションの復元をサポートしていません。",
	"chat.history.sessionSource": "セッションのソース",
	"chat.history.agentSessions": "エージェントサーバーのセッション（{agent}）",
	"chat.history.connectOnceForList":
		"{agent} のチャットで一度メッセージを送ると、サーバーのセッションがここに表示されます。",
	"chat.history.noServerList":
		"{agent} はサーバー上にセッション一覧を持たないため、ローカル履歴のみ表示できます。",
	"chat.history.searchPlaceholder": "セッションを検索…",
	"chat.history.searchAria": "セッションを検索",
	"chat.history.searchingTranscripts": "会話記録を検索中…",
	"chat.history.onlyThisFolder": "このフォルダのみ",
	"chat.history.onlyThisFolderTitle":
		"作業フォルダがこのフォルダのセッションだけを表示します。チェックを外すとすべてのフォルダのセッションが表示されます。",
	"chat.history.loadingSessions": "セッションを読み込み中…",
	"chat.history.noLocalWithCount":
		"ローカルセッションはまだありません。エージェントに {count} 件あります — 「エージェント」で確認してください。",
	"chat.history.noLocalMaybe":
		"ローカルセッションはまだありません。エージェントに保存済みのセッションがあるかもしれません — 「エージェント」で確認してください。",
	"chat.history.viewAgentSessions": "エージェントのセッションを表示",
	"chat.history.noMatch": "検索に一致するセッションがありません",
	"chat.history.noPrevious": "以前のセッションはありません",
	"chat.history.loadMore": "さらに読み込む",
	"chat.history.loading": "読み込み中…",
	// ---- Phase 3: quick prompts ----
	"chat.quickPrompts.queuedTooltip":
		"メッセージが待機中です — 別の内容を送るには編集または削除してください",
	"chat.quickPrompts.newTabTooltip":
		"クリック: 新しいタブで開く · {mod}クリック: バックグラウンドで開く · {alt}クリック: 入力欄に入れて先に編集",
	"chat.quickPrompts.thisTabTooltip":
		"クリック: このチャットで送信 · {mod}クリック: 新しいバックグラウンドタブで送信（{shift} を足すとそのタブへ移動）· {alt}クリック: 入力欄に入れて先に編集",
	"chat.quickPrompts.showMore":
		"あと {count} 件を表示 — すべてのクイックプロンプトを検索",
	"chat.quickPrompts.editPrompt": "プロンプトを編集",
	"chat.quickPrompts.copyPrompt": "プロンプトをコピー",
	"chat.quickPrompts.rename": "名前を変更",
	"chat.quickPrompts.addedToDraft":
		"下書きに追加しました — 確認して送信してください",
	"chat.quickPrompts.needsSelection":
		"「{label}」には選択範囲が必要です — 代わりに入力欄へ入れました。",
	"chat.quickPrompts.startedInNewTab":
		"「{label}」を新しいタブで開始しました。",
	"chat.quickPrompts.openedInNewTab":
		"「{label}」を編集できるよう新しいタブで開きました。",
	"chat.quickPrompts.createFromMessage":
		"このメッセージからクイックプロンプトを作成",
	"chat.quickPrompts.create": "クイックプロンプトを作成",
	"chat.quickPrompts.createFirst": "最初のクイックプロンプトを作成",
	"chat.quickPrompts.createNamed": "クイックプロンプト「{query}」を作成",
	"chat.quickPrompts.newPromptName": "新規プロンプト",
	// ---- Phase 3: A2UI interactive buttons ----
	"chat.a2ui.disabledStreaming": "この返信が終わると使えます",
	"chat.a2ui.disabledSending": "現在の返信が終わるまでお待ちください",
	"chat.a2ui.disabledQueued": "すでに送信待ちのメッセージがあります",
	"chat.a2ui.disabledRestoring": "先に会話を読み込んでいます",
	"chat.a2ui.disabledPending": "選択を送信中…",
	"chat.a2ui.disabledAnswered": "回答済み",
	"chat.a2ui.disabledSuperseded": "より新しい選択肢が下にあります",
	"chat.a2ui.inertReason":
		"ボタンを安全に表示できなかったため、内容をコードのまま残しています。",
	// ---- Phase 3: banners, blocks, and errors ----
	"chat.carriedOver.title": "{agent} から引き継いだ会話",
	"chat.carriedOver.show": "表示",
	"chat.carriedOver.hide": "非表示",
	"chat.carriedOver.you": "あなた",
	"chat.carriedOver.assistant": "アシスタント",
	"acp.connectionLost.title": "接続が閉じられました",
	"acp.connectionLost.tooLarge": "{agent} が {size} を超えるメッセージを送信したため、接続が閉じられました。",
	"acp.connectionLost.other": "{agent} との接続が閉じられました: {reason}。",
	"chat.errors.tabCrashTitle": "このタブでエラーが発生しました",
	"chat.errors.retry": "再試行",
	"chat.terminal.waitingForOutput": "出力を待っています...",
	"chat.terminal.noOutput": "出力なし",
	"chat.terminal.exitCode": "終了コード: {code}",
	"chat.terminal.signal": " | シグナル: {signal}",
	"chat.toolCall.title": "ツール呼び出し",
	"chat.toolCall.newFile": "新規ファイル",
	"chat.toolCall.lines": "{count} 行",
	"chat.toolCall.collapsed": "折りたたみ。",
	"chat.toolCall.expanded": "展開。",
	"chat.toolCall.contentRegion": "{title} の内容",
	"chat.toolCall.input": "入力",
	"chat.toolCall.output": "出力",
	"chat.toolCall.resultImageAlt": "ツールからの画像",
	"chat.toolCall.resultAudioLabel": "ツールからの音声",
	"chat.toolCall.imageNotShown": "画像（{mime}）は表示されません",
	"chat.toolCall.audioNotShown": "音声（{mime}）は再生されません",
	"chat.toolCall.imageNotSaved": "画像は保存されていません（{size} MB）",
	"chat.toolCall.audioNotSaved": "音声は保存されていません（{size} MB）",
	"chat.toolCall.unknownFileType": "不明な形式",
	"chat.toolCall.sizeBytes": "{count} バイト",
	"chat.mcpBanner.toolFailed":
		"サーバーにサインインしていないため、このツールは失敗しました。",
	"chat.mcpBanner.toolFailedOpens":
		"サーバーにサインインしていないため、このツールは失敗しました。{host} を開きます。",
	"chat.mcpBanner.looksLikeSignIn": "サインインの問題のようです",
	"chat.mcpBanner.mayNeedSignIn":
		"MCP サーバーの再サインインが必要かもしれません。セッションをやり直すと新しいサインイン要求が表示されます。",
	"chat.mcpBanner.reauthenticate": "再認証…",
	"chat.sharedLinks.none": "共有リンクはまだありません",
	"chat.sharedLinks.count": "共有リンク（{count}）",
	"chat.sharedLinks.countWithNew": "共有リンク（{count}、新着 {new} 件）",
	"chat.sessionGone.body": "このセッションは {agent} にはもうありません。",
	"chat.sessionGone.close": "閉じる",
	"chat.lossyFallback.title": "履歴から復元されたセッション",
	"chat.lossyFallback.body":
		"元のセッションはエージェント側で利用できなくなりました。以前の会話の記録をもとに作業しますが、元のセッションの内部状態や以前の推論にはアクセスできません。一部のツール出力も切り詰められている可能性があります。",
	"chat.lossyFallback.engineChanged.title": "新しいセッションを開始しました",
	"chat.lossyFallback.engineChanged.body":
		"このチャットは Kiro V3 エンジンで実行されていました。このエージェントは現在 V2 を使用しており、V2 では V3 のチャットを開けないため、会話の記録をもとに続けます。",
	"chat.lossyFallback.engineChangedOldCli.body": "このチャットは Kiro V3 エンジンで実行されていました。この Kiro CLI には V3 がないため、会話の記録をもとに続けます。V3 を使うには kiro-cli update を実行してください。",
	"chat.historyBanner.notStored":
		"このタブの履歴はローカルに保存されていません。",
	"chat.historyBanner.reloading": "再読み込み中…",
	"chat.historyBanner.reloadFromAgent": "エージェントから再読み込み",
	"chat.notifications.permissionBody": "{agent} が権限を要求しています。",
	// ---- Phase 3: boot registration labels ----
	"notices.bootPartHoverPreview": "ノートのホバープレビュー",
	"notices.bootPartRibbon": "リボンボタン",
	"notices.bootPartCommands": "コマンド",
	"notices.bootPartSettingsTab": "設定タブ",
	// ---- Phase 3 addendum ----
	"chat.notifications.responseComplete": "{agent} · 応答完了",
	"chat.picker.navigate": "移動",
	"chat.picker.addToContext": "コンテキストに追加",
	"chat.picker.dismiss": "閉じる",
	"chat.picker.run": "実行",
	"chat.picker.create": "作成",
	"chat.picker.newTab": "新しいタブ",
	"chat.picker.switch": "切り替え",
	"chat.picker.insert": "挿入",
	"chat.picker.opensInNewTab": "新しいタブで開く",
	"chat.picker.usesSelection": "選択中のテキストを使用",
	"chat.folderPicker.selectDirectory": "ディレクトリを選択",
	"chat.acpErrors.titleProtocol": "プロトコルエラー",
	"chat.acpErrors.titleInvalidRequest": "無効なリクエスト",
	"chat.acpErrors.titleMethodNotSupported": "未対応のメソッド",
	"chat.acpErrors.titleInvalidParams": "無効なパラメーター",
	"chat.acpErrors.titleInternal": "内部エラー",
	"chat.acpErrors.titleAuthRequired": "認証が必要",
	"chat.acpErrors.titleResourceNotFound": "リソースが見つかりません",
	"chat.acpErrors.titleAgent": "エージェントエラー",
	"chat.acpErrors.titleBusy": "サービス混雑中",
	"chat.acpErrors.unexpected": "予期しないエラーが発生しました。",
	"chat.acpErrors.suggestTooLong":
		"会話が長すぎます。利用できる場合は compact コマンドを使うか、新しいチャットを始めてください。",
	"chat.acpErrors.suggestBusy":
		"サービスが混み合っています。しばらく待ってからもう一度お試しください。",
	"chat.acpErrors.suggestRestart":
		"エージェントセッションをやり直してみてください。",
	"chat.acpErrors.suggestCheckConfig":
		"設定でエージェント構成を確認してください。",
	"chat.acpErrors.suggestTryAgainRestart":
		"もう一度試すか、エージェントセッションをやり直してください。",
	"chat.acpErrors.suggestCheckAuth":
		"ログインしているか、API キーが正しく設定されているか確認してください。",
	"chat.acpErrors.suggestCheckResource":
		"ファイルやリソースが存在するか確認してください。",
	"chat.acpErrors.stderrApiKeyMissing":
		"エージェントの API キーがないようです。カスタムエージェントの場合は、エージェントの環境変数設定に必要な API キー（例: ANTHROPIC_API_KEY）を追加してください。",
	"chat.acpErrors.stderrAuth":
		"エージェントが認証エラーを報告しました。API キーや資格情報が有効か確認してください。",
	"chat.acpErrors.cantStartTitle": "{agent} を起動できません",
	"chat.acpErrors.notInstalled":
		"{agent} はインストールされていないようです（\"{command}\" を実行できませんでした）。インストールするか、設定でパスを指定してください。",
	"chat.acpErrors.startupErrorTitle": "エージェント起動エラー",
	"chat.acpErrors.failedToStart": "{agent} の起動に失敗しました: {message}",
	"chat.acpErrors.checkAgentConfig":
		"設定でエージェント構成を確認してください。",
	"chat.acpErrors.pathHintWsl":
		"1. エージェントのパスを確認: WSL ターミナルで \"which {command}\" を実行して正しいパスを見つけてください。2. エージェントに Node.js が必要な場合は、一般設定の Node.js パスも確認してください（\"which node\" で見つかります）。",
	"chat.acpErrors.pathHintWin":
		"1. エージェントのパスを確認: コマンドプロンプトで \"where {command}\" を実行して正しいパスを見つけてください。2. エージェントに Node.js が必要な場合は、一般設定の Node.js パスも確認してください（\"where node\" で見つかります）。",
	"chat.acpErrors.pathHintUnix":
		"1. エージェントのパスを確認: ターミナルで \"which {command}\" を実行して正しいパスを見つけてください。2. エージェントに Node.js が必要な場合は、一般設定の Node.js パスも確認してください（\"which node\" で見つかります）。",
	"chat.acpErrors.cannotSendTitle": "メッセージを送信できません",
	"chat.acpErrors.noActiveSession":
		"アクティブなセッションがありません。接続をお待ちください。",
	"chat.acpErrors.sendFailedTitle": "メッセージ送信失敗",
	"chat.acpErrors.sendFailed": "メッセージを送信できませんでした",
	"chat.acpErrors.permissionErrorTitle": "権限エラー",
	"chat.acpErrors.permissionRespondFailed":
		"権限リクエストへの応答に失敗しました: {message}",
	"chat.acpErrors.errorOccurred": "エラーが発生しました",
	"chat.acpErrors.agentNotFoundTitle": "エージェントが見つかりません",
	"chat.acpErrors.agentNotFound":
		"ID \"{agentId}\" のエージェントが設定に見つかりません",
	"chat.acpErrors.checkYourAgentConfig":
		"設定でエージェント構成を確認してください。",
	"chat.acpErrors.sessionCreationFailedTitle": "セッション作成失敗",
	"chat.acpErrors.sessionCreationFailed":
		"新しいセッションを作成できませんでした: {message}",
	"chat.acpErrors.checkConfigTryAgain":
		"エージェント構成を確認して、もう一度お試しください。",
	"chat.history.failedFetch": "セッションの取得に失敗しました: {message}",
	"chat.history.failedLoadMore":
		"セッションの追加読み込みに失敗しました: {message}",
	"chat.history.failedRestore": "セッションの復元に失敗しました: {message}",
	"chat.history.failedFork": "セッションのフォークに失敗しました: {message}",
	"chat.history.failedDelete": "セッションの削除に失敗しました: {message}",
	"chat.history.failedUpdateTitle": "タイトルの更新に失敗しました: {message}",
	"chat.installer.noNpm":
		"npm が見つかりません。Node.js（npm を含む）をインストールしてから再試行するか、コマンドをコピーしてターミナルで実行してください。",
	"chat.installer.needsPermission":
		"このインストールには現在のアカウントにない権限が必要です。コマンドをコピーしてターミナルで実行してください（sudo が必要な場合があります）。",
	"chat.installer.noNetwork":
		"ネットワークに接続できずインストールできませんでした。接続を確認して再試行するか、コマンドをコピーしてターミナルで実行してください。",
	"chat.installer.didntFinish":
		"インストールが完了しませんでした。コマンドをコピーしてターミナルで実行すると、完全なエラーを確認できます。",
	"chat.updateBanner.migrationTitle": "パッケージの移行が必要",
	"chat.updateBanner.renamed":
		"\"{old}\" は \"{new}\" に名前が変わりました。\nターミナルで次を実行してください:",
	"chat.updateBanner.updateTitle": "エージェントの更新があります",
	"chat.updateBanner.updateAvailable":
		"{package}: {current} → {latest}。\nターミナルで次を実行してください:",
	"modals.mcpAuth.linkExpiry":
		"サインインリンクはしばらくすると期限切れになります – ページにエラーが表示されたら、セッションをやり直して新しいリンクを取得してください。",
	"helperSessions.helperAsks": "ヘルパー {title} が次の操作を求めています: {tool}",
	"helperSessions.helperRequestMoved":
		"ヘルパー {title} が次の操作を求めました: {tool}。このリクエストは別のチャットのタブに移動しました。",
	"chat.helperSessions.waitingInParent": "{parent} で承認を待っています",
	"chat.toolCall.openHelper": "ヘルパーを開く",
	"chat.toolCall.openHelperNamed": "ヘルパー {title} を開く",
	"chat.toolCall.spawnTask": "次のタスクでヘルパーセッションを開始します:",
	"chat.toolCall.spawnAgent": "エージェント: {agent}",
	"chat.toolCall.spawnModel": "モデル: {model}",
	"chat.messages.helperLimitRejected_one":
		"Kiro が別のヘルパーの開始を求めました。作業中または開始中のヘルパーが 1 件あり、設定の上限に達しています。",
	"chat.messages.helperLimitRejected_other":
		"Kiro が別のヘルパーの開始を求めました。作業中または開始中のヘルパーが {count} 件あり、設定の上限に達しています。",
	"chat.messages.helperUnasked_one":
		"Kiro が確認なしでヘルパーを開始しました。作業中または開始中のヘルパーは 1 件です。",
	"chat.messages.helperUnasked_other":
		"Kiro が確認なしでヘルパーを開始しました。作業中または開始中のヘルパーは {count} 件です。",
	"chat.toolCall.runsInHelper": "ヘルパー {title} で実行",
	"chat.toolCall.targetIsChatIdNamed": "これは {title} のチャット ID です。Kiro のセッションツールにはセッション ID が必要です:",
	"chat.toolCall.targetIsChatId": "これはチャット ID です。Kiro のセッションツールにはセッション ID が必要です:",
	"chat.toolCall.targetUnknown": "この保管庫に、この ID の保存済みチャットはありません。",
	"chat.toolCall.answer.allowed": "許可済み",
	"chat.toolCall.answer.alwaysAllowed": "常に許可",
	"chat.toolCall.answer.denied": "拒否",
	"chat.toolCall.answer.cancelled": "キャンセル",
	"notices.helperNotSaved":
		"[Agent Console] そのヘルパーのチャットはこのコンピューターに保存されていないため、ここでは開けません。",
	"chat.helperTray.label": "ヘルパー",
	"chat.helperTray.working": "{count} 件が作業中",
	"chat.helperTray.needApproval_one": "1 件が承認待ち",
	"chat.helperTray.needApproval_other": "{count} 件が承認待ち",
	"chat.helperTray.noneWorking": "作業中なし",
	"chat.helperTray.state.approval": "承認待ち",
	"chat.helperTray.state.working": "作業中",
	"chat.helperTray.state.done": "完了",
	"chat.helperTray.state.stopped": "停止",
	"chat.helperTray.state.error": "エラー",
	"chat.helperTray.state.output_limit": "出力上限に到達",
	"chat.helperTray.state.step_limit": "ステップ上限に到達",
	"chat.helperTray.state.refused": "拒否",
	"chat.helperTray.state.ended": "終了",
	"chat.helperTray.state.no_turn": "まだターンなし",
	"chat.helperTray.state.unknown": "状態不明",
	"chat.helperTray.state.idle": "アイドル",
	"chat.helperTray.state.not_running": "ここでは実行されていません",
	"chat.helperTray.notRunningTooltip": "このチャットの Kiro プロセスはこのヘルパーを実行していません。開くと、何をしたか確認できます。",
	"chat.helperTray.clear": "消去",
	"chat.helperTray.clearNamed": "{title} を消去",
	"chat.helperTray.stop": "停止",
	"chat.helperTray.stopNamed": "{title} を停止",
	"chat.helperTray.review": "確認",
	"chat.helperTray.reviewNamed": "{title} を確認",
	"chat.whatsNew.helpers.title": "ヘルパーセッション",
	"chat.whatsNew.helpers.body": "1 つのチャットをまとめ役にできます。作業を分けてヘルパーに任せ、結果を受け取れます（Kiro CLI、Claude Code、Codex）。",
	"chat.whatsNew.tabList.title": "タブ一覧",
	"chat.whatsNew.tabList.body": "たくさんのタブの中でチャットを見失ったら、名前、フォルダー、エージェントの一部を入力して探すか、一覧を最終アクティビティ、状態、タイトルで並べ替えます。",
	"chat.whatsNew.showTabList": "タブ一覧を表示",
	"chat.whatsNew.docs.helperSessions": "Helper Sessions",
	"chat.whatsNew.docs.tabbedSessions": "Tabbed Sessions",
	"chat.whatsNew.docsTooltip": "ドキュメントで {page} を開く",
	"settings.permissionPrompts.name": "権限の確認",
	"settings.permissionPrompts.desc": "コンポーザーの {agent} の Mode メニューで設定します。",
	"chat.composer.autoAllowLabel": "自動許可",
	"chat.composer.autoAllowHeading": "自動許可",
	"chat.composer.autoAllowAsk": "権限リクエストを表示",
	"chat.composer.autoAllowSettings": "自動許可の設定…",
	"chat.permission.patternWritesFiles": "これらのコマンドが > で任意のファイルに書き込むことも許可されます。",
	"chat.permission.kiroHint.own": "確認を止めるには、「常に許可」を選ぶか、このツールを Kiro エージェントの allowedTools に追加してください。",
	"chat.permission.kiroHint.ownNoAlways": "確認を止めるには、このツールを Kiro エージェントの allowedTools に追加してください。",
	"chat.permission.kiroHint.helper": "確認を止めるには、「常に許可」を選ぶか、このツールをこのヘルパーが実行する Kiro エージェントの allowedTools に追加してください。",
	"chat.permission.kiroHint.helperNoAlways": "確認を止めるには、このツールをこのヘルパーが実行する Kiro エージェントの allowedTools に追加してください。",
	"chat.permission.kiroHint.default": "確認を止めるには、「常に許可」を選ぶか、独自の Kiro エージェントを作成してこのツールをその allowedTools に追加してください。",
	"chat.permission.kiroHint.defaultNoAlways": "確認を止めるには、独自の Kiro エージェントを作成してこのツールをその allowedTools に追加してください。",
	"chat.permission.kiroHint.howToStop": "確認を止める方法",
	"chat.permission.kiroHint.gotIt": "了解",
	"settings.globalAutoAllow.name": "権限を自動許可",
	"settings.globalAutoAllow.desc": "Agent Console が Kiro CLI、OpenCode、カスタムエージェントの権限リクエストに 1 回だけの許可で代わりに応答します。組み込みの Claude Code、Codex、Gemini CLI、Antigravity CLI エージェントは、それぞれのモードメニューを使います。Kiro の「変更を確認」は常にあなたを待ちます。Kiro V3 では、Kiro エージェントの設定が確認を求めるリクエストと、Kiro 自身のファイルツールが設定ファイルを変更するリクエストも待ちます。それ以外は、ファイルを書き込むシェルコマンドを含めて応答されます。⚠ 注意して使用してください – エージェントはどのツールでも実行できます。",
	"settings.permissionPrompts.kiroDescAutoAllow": "この Kiro エージェントの設定（allowedTools）で設定するか、Kiro が提示する承認で「常に許可」を選びます。V3 では「変更を確認」は Autopilot チップに従います。または「権限」で「権限を自動許可」をオンにします。",
	"chat.composer.autoAllowTooltipGlobal": "Agent Console が Kiro CLI、OpenCode、カスタムエージェントの権限リクエストに 1 回だけの許可で代わりに応答します。「権限リクエストを表示」で、すべてに対してオフになります。",
	"notices.autoAllowCarriedOverGlobal": "[Agent Console] この更新前に自動許可がオンだったため、Kiro CLI、OpenCode、カスタムエージェントでオンのままです。Claude Code、Codex、Gemini CLI、Antigravity CLI はそれぞれのモードメニューを使います。「設定 › 権限」または自動許可チップからオフにできます。",
	"notices.globalAutoAllowMigrated": "[Agent Console] 自動許可は Kiro CLI、OpenCode、カスタムエージェント共通の 1 つの設定になりました。以前オンだったため、Kiro CLI を含むすべてでオンです。「設定 › 権限」または自動許可チップからオフにできます。",
	"chat.permission.kiroHint.askRule": "Kiro が確認するのは、Kiro エージェントの設定がこれを確認するよう指定しているためです。自動許可はこれらに応答しません。",
	"chat.permission.kiroHint.protectedPath": "Kiro は自身のツールが設定ファイルを変更する前に確認します。自動許可はこれらに応答しません。",
	"chat.permission.kiroHint.spawn": "Kiro はヘルパーを開始するたびに確認します。",
	"chat.permission.kiroHint.notSaveable": "Kiro が確認するのは、このコマンドのルールを保存できないためです。",
	"chat.permission.kiroHint.kiroOwn": "Kiro は自身のルールによってこれを確認します。",
	"chat.permission.kiroHint.noRule": "Kiro が確認するのは、Kiro エージェントにこのツールを許可するルールがないためです。",
	"chat.permission.kiroHint.turnOnAutoAllow": "確認を止めるには、設定で「権限を自動許可」をオンにしてください。",
	"chat.permission.kiroHint.orTurnOnAutoAllow": "または、設定で「権限を自動許可」をオンにしてください。",
	"chat.permission.kiroHint.noAllowOnce": "自動許可は 1 回だけの許可でのみ応答しますが、このリクエストにはそれがありません。",
	"settings.kiroArgNotice.modelV3": "--model {value}: チャット開始時、Agent Console はコンポーザーで最後に選んだ {pick} を要求します。選択がある間、Kiro V3 にこのフラグは渡されません。",
	"settings.kiroArgNotice.modelV2": "--model {value}: チャット開始時、Agent Console はコンポーザーで最後に選んだ {pick} を要求します。このフラグは {pick} が利用できない場合にのみ適用されます。",
	"settings.kiroArgNotice.agent": "--agent {value}: チャット開始時、クイックプロンプトや再度開いたタブが独自に設定しない限り、Agent Console はコンポーザーで最後に選んだ {pick} に切り替えます。このフラグは {pick} が利用できない場合にのみ適用されます。",
	"settings.kiroArgNotice.effort": "--effort {value}: チャット開始時、Agent Console はコンポーザーで最後に選んだ {pick} を要求します。",
	"settings.kiroArgNotice.trust": "{flag}: Kiro V3 はこのフラグを無視します。このエージェントの allowedTools を使うか、Kiro が提示する場合は承認で Always allow を選んでください。",
	"settings.geminiArgNotice.replaced":
		"{flag}: チャットの開始時、クイックプロンプトや再度開いたタブが独自のモードを設定しない限り、Agent Console は Gemini に、コンポーザーで最後に選んだモード {pick} への切り替えを求めます。モードはコンポーザーで選んでください。",
	"settings.geminiArgNotice.relaxesTools":
		"この選択では、新しい Gemini チャットが確認なしでツールを実行できます。",
	"settings.geminiArgNotice.relaxesEdits":
		"この選択では、新しい Gemini チャットが確認なしでファイルを編集できます。",
	"settings.geminiArgNotice.pickYolo":
		"チャットの開始時、クイックプロンプトや再度開いたタブが独自のモードを設定しない限り、Agent Console は Gemini に、最後に選んだモード YOLO への切り替えを求めます。そのため新しい Gemini チャットは確認なしでツールを実行できます。再び確認を受けるには、コンポーザーで Default を選んでください。",
	"settings.geminiArgNotice.pickAutoEdit":
		"チャットの開始時、クイックプロンプトや再度開いたタブが独自のモードを設定しない限り、Agent Console は Gemini に、最後に選んだモード Auto Edit への切り替えを求めます。そのため新しい Gemini チャットは確認なしでファイルを編集できます。再び確認を受けるには、コンポーザーで Default を選んでください。",
});
