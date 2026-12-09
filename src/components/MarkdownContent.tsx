import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Image as ImageIcon, FileText } from 'lucide-react';
import { isMockMode } from '../lib/api';

interface MarkdownContentProps {
  content: string;
  workspacePath?: string;
  onPreviewImage?: (imagePath: string, name: string) => void;
  onOpenLocalFile?: (filePath: string) => void;
  onOpenExternal?: (url: string) => void;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;

function safeUrlTransform(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';
  if (/^(javascript|vbscript):/i.test(trimmed)) return '';
  // 放行 http/https/mailto/file/bochira-media 以及相对与绝对本地路径
  if (/^(https?:|mailto:|file:|bochira-media:|data:image\/)/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed.startsWith('#')) {
    return trimmed;
  }
  // 没有显式协议的相对文件名（如 "全员头像-r03.png"）
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function resolveLocalPath(rawUrl?: string, workspacePath?: string): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('#') || /^(https?:|mailto:|data:)/i.test(trimmed)) {
    return null;
  }

  // 去掉行号锚点 (#L10-L20) 与查询参数
  const withoutHash = trimmed.split('#')[0].split('?')[0];
  if (!withoutHash) return null;

  if (/^file:\/\//i.test(withoutHash)) {
    // file:///path/to/file -> /path/to/file
    const stripped = withoutHash.replace(/^file:\/\//i, '');
    return safeDecode(stripped);
  }

  if (withoutHash.startsWith('/')) {
    return safeDecode(withoutHash);
  }

  // 相对路径：基于当前场次工作区拼接
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(withoutHash) && workspacePath) {
    const cleanRel = safeDecode(withoutHash).replace(/^\.\//, '');
    const base = workspacePath.endsWith('/') ? workspacePath.slice(0, -1) : workspacePath;
    return `${base}/${cleanRel}`;
  }

  return null;
}

function toBochiraMediaUrl(localPath: string): string {
  if (isMockMode) return '';
  return `bochira-media://local?path=${encodeURIComponent(localPath)}`;
}

function extractBaseName(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] || filePath;
}

const CodeBlock: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-2.5 rounded-xl border border-[#2C2C32] bg-[#08080A] overflow-hidden">
      <div className="flex items-center justify-between px-3 py-1.5 bg-[#121216] border-b border-[#24242A]">
        <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#1C1C22] hover:bg-white hover:text-[#0A0A0B] text-[10px] font-bold text-zinc-300 transition-colors"
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? '已复制' : '复制代码'}
        </button>
      </div>
      <pre className="!m-0 !border-0 !rounded-none !bg-transparent p-3 overflow-x-auto">
        <code className="font-mono text-[12px] leading-relaxed text-zinc-100">{code}</code>
      </pre>
    </div>
  );
};

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  workspacePath,
  onPreviewImage,
  onOpenLocalFile,
  onOpenExternal,
}) => {
  if (!content || !content.trim()) {
    return null;
  }

  return (
    <div className="bochira-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={safeUrlTransform}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children, ...props }) {
            const match = /language-([^\s]+)/.exec(className || '');
            const text = String(children ?? '').replace(/\n$/, '');
            const isBlock = Boolean(match) || text.includes('\n');
            if (isBlock) {
              return <CodeBlock language={match?.[1] || ''} code={text} />;
            }
            return (
              <code className={className} {...props}>
                {children}
              </code>
            );
          },
          table({ children }) {
            return (
              <div className="overflow-x-auto my-2.5">
                <table>{children}</table>
              </div>
            );
          },
          img({ src, alt }) {
            const localPath = resolveLocalPath(src, workspacePath);
            const resolvedSrc = localPath ? toBochiraMediaUrl(localPath) : src || '';
            const label = alt || (localPath ? extractBaseName(localPath) : '图片');
            if (!resolvedSrc) {
              return (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#18181C] border border-[#323238] text-xs text-zinc-300">
                  <ImageIcon className="w-3.5 h-3.5" />
                  {label}
                </span>
              );
            }
            return (
              <button
                type="button"
                onClick={() => {
                  if (localPath && onPreviewImage) {
                    onPreviewImage(localPath, label);
                  }
                }}
                className="block my-2 rounded-xl overflow-hidden border border-[#323238] hover:border-white bg-[#0A0A0B] transition-colors text-left"
                title={localPath ? `点击放大预览：${localPath}` : label}
              >
                <img
                  src={resolvedSrc}
                  alt={label}
                  className="max-h-72 max-w-full object-contain block"
                />
              </button>
            );
          },
          a({ href, children, ...props }) {
            const localPath = resolveLocalPath(href, workspacePath);
            if (localPath) {
              const isImage = IMAGE_EXT_RE.test(localPath);
              const fileName = extractBaseName(localPath);
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (isImage && onPreviewImage) {
                      onPreviewImage(localPath, fileName);
                    } else if (onOpenLocalFile) {
                      onOpenLocalFile(localPath);
                    }
                  }}
                  title={isImage ? `点击预览高清大图：${localPath}` : `点击打开本地文件：${localPath}`}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded-md bg-[#18181E] border border-[#363640] hover:border-white hover:bg-[#23232C] text-white underline decoration-zinc-500 hover:decoration-white align-baseline transition-colors text-left"
                >
                  {isImage ? (
                    <ImageIcon className="w-3 h-3 shrink-0 text-zinc-200" />
                  ) : (
                    <FileText className="w-3 h-3 shrink-0 text-zinc-300" />
                  )}
                  <span>{children}</span>
                </button>
              );
            }

            return (
              <a
                href={href}
                onClick={(e) => {
                  if (href && /^https?:\/\//i.test(href) && onOpenExternal) {
                    e.preventDefault();
                    onOpenExternal(href);
                  }
                }}
                target="_blank"
                rel="noreferrer"
                className="underline decoration-zinc-500 hover:decoration-white text-white"
                {...props}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
