# 更新 DSH 索引 / Updating the DSH index

1. 在 `plugins/dsh/package.json` 更新版本，运行 `npm test`，检查 `npm pack --workspace dsh-tokenboo --dry-run` 的文件列表。提交并审查插件改动。
2. 在仓库根目录创建该插件独有的版本标签。索引记录标签指向的完整提交、相对路径和提交时间。旧版本继续指向原提交。
3. 生成并审查 `index.json`，将它作为独立提交与插件标签一同发布。不要移动已经公开的标签。

Run tests and inspect the package contents before tagging a committed version. Generate the index in a separate commit. Push the tag and index together after reviewing both. Never move a published tag.

```sh
version=$(node -p "require('./plugins/dsh/package.json').version")
git tag "dsh-tokenboo@$version"
npm run index:dsh
git add index.json
git diff --cached --stat
git commit -m "Update DSH index for $version"
git push --atomic origin main "refs/tags/dsh-tokenboo@$version"
```

发布后用 [DSH 的索引校验器](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/util/plugin-market-index) 解析公开 JSON，核对安装参数使用 `plugins/dsh` 子目录和预期提交。OpenCode 和 Codex 的更新不需要重建 DSH 索引。

Validate the public JSON with the DSH index parser. Check the resolved commit and package subdirectory. Other clients can change without rebuilding this index.

## 国内 OSS 安装源

使用 Node.js 24.21+ 在仓库根目录运行 `node scripts/dsh-oss.mjs /path/to/site`。脚本核对版本标签和 Git 索引，读取已发布的包信息并保留历史版本，生成 DSH 索引、图标、npm 元数据和带 SHA-512 完整性校验的安装包。若同一版本的安装包内容变化，必须升级版本号。

从 tgz 的 `package/` 生成目录名为 `dsh-tokenboo/` 的 ZIP。只发布公开文件，禁止上传凭据、测试配置和本地 profile。将 `files/` 和 `icons/` 中的新文件上传到公开插件目录，禁止覆盖同版本文件。校验匿名 HTTPS 下载后，依次发布 `npm/dsh-tokenboo`、`index.json`，二者使用 JSON 类型和重新验证缓存策略。并发发布时核对旧对象 ETag，避免丢失更新。

使用 DSH 自带的索引解析器解析线上 JSON，用其返回的 registry 和精确版本在空目录安装，检查包内 icon、两种语言的 meta.detail 和相对路径截图。DSH 0.4.0-rc.2 对自定义 npm 源不会在安装前读取包内 Markdown，索引主页指向拓普接入教程，安装后可查看包内详情。GitHub 的独立索引继续使用固定 commit，供需要 Git 安装的用户选择。
