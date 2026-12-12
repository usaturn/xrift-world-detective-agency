/**
 * 利用者に見せる誤り（入力の欠け、展開できない参照、未対応の形）。
 * CLI は message を標準エラー出力に書き、終了コード 1 で止まる。
 */
export class ConvertError extends Error {}
