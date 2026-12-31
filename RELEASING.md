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
