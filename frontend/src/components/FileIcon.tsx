import {
  Archive,
  File,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Presentation,
} from 'lucide-react';
import { getFileKind } from '../lib/format';

export function FileIcon({ mimeType, className = 'h-5 w-5' }: { mimeType: string; className?: string }) {
  const kind = getFileKind(mimeType);
  switch (kind) {
    case 'image':
      return <FileImage className={`${className} text-[#2f6fb3]`} />;
    case 'video':
      return <FileVideo className={`${className} text-[#6f5ba8]`} />;
    case 'audio':
      return <FileAudio className={`${className} text-[#b84f60]`} />;
    case 'pdf':
      return <FileText className={`${className} text-[#b43e47]`} />;
    case 'sheet':
      return <FileSpreadsheet className={`${className} text-[#2d7a4c]`} />;
    case 'slide':
      return <Presentation className={`${className} text-[#c77a1c]`} />;
    case 'doc':
    case 'text':
      return <FileText className={`${className} text-[#0e6f64]`} />;
    case 'archive':
      return <Archive className={`${className} text-[#7a6345]`} />;
    default:
      return <File className={`${className} text-[#5c6f6c]`} />;
  }
}
