import { useDropzone } from 'react-dropzone';
import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { uploadDocument } from '@/lib/api-documents';
import { toast } from '@/components/ui/use-toast';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';

export function UploadDropzone() {
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);

  const onDrop = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      setUploading(true);
      try {
        await uploadDocument(file);
        await queryClient.invalidateQueries({ queryKey: ['documents'] });
        toast({ title: '업로드 완료', description: file.name });
      } catch (err) {
        const status = (err as ApiError).status;
        const msg =
          status === 413
            ? '파일이 너무 큽니다 (최대 50MB).'
            : status === 400
              ? 'PDF 파일만 업로드할 수 있습니다.'
              : '업로드 중 오류가 발생했습니다.';
        toast({ title: '업로드 실패', description: msg, variant: 'destructive' });
      } finally {
        setUploading(false);
      }
    },
    [queryClient],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    multiple: false,
    disabled: uploading,
  });

  return (
    <div
      {...getRootProps()}
      className={cn(
        'border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors',
        isDragActive ? 'border-primary bg-accent' : 'border-border hover:border-primary/50',
        uploading && 'opacity-50 cursor-not-allowed',
      )}
    >
      <input {...getInputProps()} />
      {uploading ? (
        <p className="text-muted-foreground">업로드 중...</p>
      ) : isDragActive ? (
        <p className="text-primary">여기에 놓으세요</p>
      ) : (
        <p className="text-muted-foreground">
          PDF 파일을 드래그하거나 클릭해서 업로드하세요
        </p>
      )}
    </div>
  );
}
