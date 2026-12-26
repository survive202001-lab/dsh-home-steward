# 第三方数据与许可声明

## HowToCook 菜谱数据

鲸鱼小管家内置的 373 道公开菜谱（`data/howtocook-recipes.json`）来自开源项目 **HowToCook**：

- 项目：https://github.com/Anduin2017/HowToCook
- 上游许可：**The Unlicense**（公有领域奉献）
- 本插件所用快照：`dsh-cookbook@1.0.2` 本地包中的 `data/recipes.json`
- 本插件处理方式：仅保留文字菜谱、上游链接、分类、用料与步骤；把原始用量归一成便于库存匹配的结构化字段，同时保留 `amountRaw` 原文；为便于本地展示，对过长步骤按标点分段并省略图片文件本身。内置菜谱在插件内只读，不修改上游仓库。

HowToCook 的名称与菜谱内容归其原作者及贡献者所有；引用不表示原作者对本插件背书。菜谱文字采用 Unlicense，本插件自身的程序代码采用 MIT；两者分别适用。

Unlicense 全文：https://unlicense.org/

```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <https://unlicense.org/>
```
