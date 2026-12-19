---
title: '3.2GB 的 explorer 宿主：卡顿不是内存不够，是文件夹选项勾错了'
cover: /img/cover-34.jpg
description: '老机器上 16GB 内存只剩 3GB 空闲，元凶是 explorer 的一个独立宿主进程吃了 3.2GB。反查 CLSID 定位到「在单独的进程中打开文件夹窗口」这个选项，关掉后新窗口改走共享宿主，只占 94MB。'
keywords: Windows, explorer, 内存, SeparateProcess, CLSID, shell 扩展, 老机型
categories:
  - 折腾
tags:
  - Windows
  - 内存
  - 踩坑
abbrlink: 5ed6705c
date: 2026-12-20 00:30:00
main_color: '#2f5b8f'
---

老机器 16GB 内存常年只剩 4GB，以为该加内存了。查进程的时候发现一个 `explorer.exe` 稳稳占着 3.2GB，而真正的桌面 shell 只占 211MB。清掉它之后空闲内存直接从 3.2GB 回到 6.4GB——**容量根本没见底，是进程泄漏把内存吃掉了**。

## 一、两个 explorer，只有一个正常

先看进程列表：

| PID | 命令行 | 线程 | 句柄 | 占用 |
|---|---|---|---|---|
| 5908 | `C:\Windows\Explorer.EXE` | 108 | 2798 | 211 MB |
| 10524 | `C:\Windows\explorer.exe /factory,{ceff45ee-...} -Embedding` | 15 | 1063 | 3246 MB |

第一个是桌面 shell，任务栏、图标、开始菜单都靠它，211MB 正常。第二个带 `/factory,{CLSID} -Embedding`，是被当成 COM 本地服务器启动的，不是普通窗口。

它还有个可疑点：父进程是 `svchost.exe -k DcomLaunch`。也就是说这个进程不是用户双击文件夹拉起来的，而是某个 DCOM 请求激活的。

## 二、反查 CLSID

`{ceff45ee-c862-41de-aee2-a022c81eda92}` 查注册表：

- `HKCR\CLSID\{ceff45ee...}` → `CLSID_SeparateSingleProcessExplorerHost`
- `LocalServer32` → `C:\Windows\explorer.exe /factory,{ceff45ee...}`

名字已经把机制写明白了：**单进程独立 Explorer 宿主**。Windows 把文件夹窗口的 shell 扩展隔离到这种进程里跑，免得一个扩展崩掉带崩桌面。

那它为什么会被拉起来？看当前用户的文件夹选项：

```
HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced
  SeparateProcess = 1
```

`SeparateProcess=1` 就是文件夹选项里的「在单独的进程中打开文件夹窗口」。勾上之后，每开一个文件夹窗口，DcomLaunch 就激活一个 `SeparateSingleProcessExplorerHost`。平时占几十 MB 没事，一旦哪个 shell 扩展在里面泄漏，就是几个 GB。

顺手扫了 ContextMenuHandlers、ShellIconOverlayIdentifiers、ShellExecuteHooks、Desktop NameSpace 这些注册点：右键菜单只有系统自带的 Compatibility、CryptoMenu，图标覆盖层只有 EnhancedStorage 和 Offline Files，没有明显的第三方元凶。也就是说扩展可能是系统的、也可能是某个在特定窗口才加载的东西，但它是在这个独立宿主里涨到 3.2GB 的。

## 三、先清再堵

清理不用重启桌面，直接结束那个宿主：

```powershell
Stop-Process -Id 10524 -Force
```

主 explorer 没动，任务栏没闪，空闲内存从 3.2GB 回到 6.4GB。等 25 秒观察，没复现。

光清进程没用——下次开文件夹窗口它还会起来。把根堵上：

```powershell
Set-ItemProperty `
  -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' `
  -Name SeparateProcess -Value 0 -Type DWord
```

这个设置立即生效，不用重启 shell。改完再开一个文件夹窗口验证：新进程变成了 `{75dff2b7-6936-4c06-a8bb-676a7b00b24b}`，反查是 `CLSID_SeparateMultipleProcessExplorerHost`——多进程共享宿主，只占 94MB，正常。泄漏那个 `ceff45ee` 宿主不再出现。

关掉测试窗口，最后只剩主 explorer 211MB，空闲 6.41GB。

## 四、要不要加内存

卡顿主因既然是进程泄漏，加内存就降到次要位置了。按性价比排：

| 优先级 | 动作 | 收益 |
|---|---|---|
| 1 | 结束泄漏宿主 + 关掉独立进程选项 | 立刻释放 3.2GB，零成本 |
| 2 | BIOS 开 XMP/DOCP，DDR4-2133 → 2933 | 2700X 官方支持 2933，免费提升带宽 |
| 3 | 加同型号内存到 32GB | 4 个插槽只用 2 个，约 100–150 元 |
| 4 | 关 QQNT 后台、AnyDesk 自启 | 省约 600MB |
| 5 | 页面文件从 2.4GB 调到 8GB 固定 | 峰值只用到 0.3GB，收益小 |

其中第 2 项我不建议由脚本代劳，进 BIOS 自己开更稳；不稳定就退回 2666。

## 五、复现时怎么查

以后再遇到 explorer 占用异常，按这个顺序：

1. `Get-Process explorer` 看是不是出现了带 `/factory,{CLSID}` 的第二个进程
2. `Get-CimInstance Win32_Process -Filter "Name='explorer.exe'"` 看命令行和父进程
3. 用 CLSID 反查 `HKCR\CLSID\{...}` 和 `LocalServer32`，确认是哪类宿主
4. 查 `SeparateProcess` 是不是被改回 1
5. 结束宿主后观察是否复现；复现就要上 ShellExView 逐个禁第三方右键菜单扩展定位

**结论**：这台机器的卡顿不是内存不够，是文件夹选项把窗口隔离到独立进程，而里面某个扩展泄漏了 3.2GB。关掉那个选项，内存立刻回来一半。
