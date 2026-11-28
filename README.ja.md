# agentic-expo-starter

[English](README.md) | 日本語

Expo と AI エージェント（Claude Code）で、iOS アプリをひとりで安く作るための GitHub テンプレートです。最小の Expo アプリ、厳しめのテストと Lint の一式、エージェントの開発フロー（Issue → 実装役のサブエージェント → 開発ループ → 敵対的レビュー → PR → マージ）が入っています。開発の決まりを守るファイルの変更には、人の確認が要ります。

## 中身

- **最小のアプリ**: Expo Router の画面 1 つ（`src/app/`）と、テストつきの純粋な TypeScript のモジュール 1 つ（`src/domain/`）。開発用ビルドと Continuous Native Generation（`ios/`・`android/` は git に入れない）
- **開発ループ**: `npm run check`（TypeScript・ESLint・ast-grep・knip・Prettier・Vitest）、`npm run bundle`、`npx --no-install mutator --since origin/main`（ミューテーションテスト）、`npm run test:e2e`（Web 向けの書き出しを Playwright で確かめる）
- **環境の判定**: `scripts/dev-env.mjs` が、Claude Code のセッションの始めに、このマシンでできることを `[dev-env]` の行で表示し、ここで動かせない script を止める
- **エージェントの開発フロー**: `CLAUDE.md`・`AGENTS.md`（決まり）、`.claude/skills/`（`issue-workflow`・`decide`・`mutator`・`mutation-test-loop`）、`.claude/agents/`（`implementer`・`adversarial-reviewer`）、`.claude/settings.json` の絞った許可
- **GitHub**: Issue と PR のテンプレート、決まりを守るファイルのチェック、無料枠に収まる CI、Dependabot はセキュリティ更新だけ
- **EAS**: シミュレーター用と内部配布用のビルドを、確かめてから呼ぶ script
- **決定の記録**: `docs/adr/` に、上のそれぞれがなぜこうなっているかを、採らなかった案とともに書いています（英語）

## 始め方

1. GitHub で **Use this template** を押して、自分のリポジトリを作る
2. clone して入れる

   ```bash
   npm ci
   npm run check
   npm run env
   ```

3. `npm run init` でアプリの名前を変える。アプリ名・slug（URL スキームにも使う）・Bundle Identifier（Android の package にも使う）・GitHub のリポジトリ（`owner/name`）を聞かれる。`--name`・`--slug`・`--bundle-id`・`--repo` で渡してもよい:

   ```bash
   npm run init -- --name "My App" --slug my-app --bundle-id com.yourname.myapp --repo yourname/my-app
   ```

   どのファイルも変える前にすべての値を確かめ、2 回目は動かず、EAS にも GitHub にもログインしない。終わりに、残りの作業（push、下のラベル、`eas init` と `EAS_PROJECT_ID`）を表示する。`eas init` の前に、結果をコミットしておく
4. GitHub で:
   - ラベル `in-progress`・`needs-decision`・`ready`・`human-approved` を作る（Issue のテンプレートが使う `enhancement`・`bug`・`decision`・`chore` も）
   - リポジトリのセキュリティの設定で、Dependabot のアラートとセキュリティ更新を有効にする
5. リポジトリで Claude Code を起動し（`claude`）、変更を頼む。エージェントは先に Issue を下書きし、`issue-workflow` スキルに従って進めます

## Mac があるとき・ないとき

- **Mac があるとき**（Xcode を入れたもの）: `npm run ios` でシミュレーターでビルドして動かし、`npm run verify:ios` でネイティブのプロジェクトがビルドできるかを確かめる。EAS の枠は使わない
- **Mac がないとき**（Windows・Linux・クラウド）: ロジックと画面は、どこでも書いて確かめられる（`npm run check`、Web での `npm run test:e2e`）。iOS は EAS でクラウドでビルドする: `npm run build:ios:simulator`（Apple Developer Program は要らない）、登録した iPhone 向けには `npm run build:ios:cloud`・`build:ios:preview`（メンバーシップが要る）。詳しくは `docs/eas-build.md`
- アカウントに関わる操作は自分で行う: ビルドするマシンに EAS CLI を入れる、`eas login`、署名の資格情報を作る。エージェントは App Store Connect や TestFlight に出しません

## 無料枠

- **GitHub Actions**: Free プランの非公開リポジトリには、月ごとの分数の枠があります。そのため、ふだんの PR では CI を動かさず、エージェントが開発ループの結果を PR にコメントします。CI は 1 日 1 回 main で動き、依存のファイルや決まりを守るファイルを変える PR でも動きます（docs/adr/0006-ci-minutes.md）。公開リポジトリは無料の分数が多くなります
- **EAS Build**: 無料プランは月のビルドの回数が少なめです。[expo.dev/pricing](https://expo.dev/pricing) で確かめてください。JS だけの変更なら作り直しは要りません（入れた開発用ビルドが `npm start` から JS を読み込みます）
- GitHub の有料の機能は要りません。決まりを守るチェックは、ブランチ保護ではなくラベルで動きます

## Claude Code の CLI だけで使う・デスクトップアプリやクラウドも使う

- **CLI だけ**: 1 つのセッションがすべてを行います。Issue の下書き、`implementer` への依頼、開発ループ、`adversarial-reviewer` への依頼、PR の作成とマージ。決まりを守るファイルを変える PR は、別に開いた新しい `claude` のセッションでレビューし、そのあと自分で `human-approved` を付けてマージします
- **デスクトップアプリやクラウドのセッション**（任意）: 相談のセッションが利用者と話し、合意した Issue を待ち行列（`ready`）に入れ、開発用のセッションを 1 つずつ立てて消化させます。`.claude/skills/issue-workflow/SKILL.md` の最後の節を見てください

## ライセンス

MIT（`LICENSE`）。`mutator` と `mutation-test-loop` のスキルは @mizchi/mutator のもので、MIT ライセンスです（`THIRD_PARTY_NOTICES.md`）。
