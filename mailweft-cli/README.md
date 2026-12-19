# MailWeft CLI

这是可选的本机 API 客户端。先运行 MailWeft，再从仓库根目录执行下列命令。默认按只读权限配对，首次使用可能询问是否启用对外 API。

```bash
uv tool install ./mailweft-cli
mailweft-cli auth login --scopes read
mailweft-cli auth status
mailweft-cli emails list --limit 5
mailweft-cli --help
```

需要切换本机端口时，在配对时传入 `--base-url http://127.0.0.1:端口`，替换为实际端口。

配置路径为 `~/.config/mailweft-cli/config.json`。macOS 将 API Key 放在登录钥匙串，首次读取旧配置时自动迁移，校验成功后才替换文件。其他系统使用限制权限的明文配置文件。支持 `MAILWEFT_BASE_URL` 和 `MAILWEFT_API_KEY`。不要提交配置或含信件内容的命令输出。用 `mailweft-cli auth logout` 清除本机配置，在 MailWeft 设置中撤销对应的 API Key。
