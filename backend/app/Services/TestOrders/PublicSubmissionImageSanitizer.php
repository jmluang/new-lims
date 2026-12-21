<?php

namespace App\Services\TestOrders;

use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class PublicSubmissionImageSanitizer
{
    private const MAX_EDGE = 8000;

    private const MAX_PIXELS = 16_000_000;

    /**
     * Decode the upload as a real image and store only the re-encoded bytes.
     *
     * @return array{path: string, size: int, original_name: string}
     */
    public function store(UploadedFile $upload, string $directory): array
    {
        $raw = file_get_contents($upload->getRealPath() ?: '');
        if (! is_string($raw) || $raw === '') {
            $this->reject();
        }

        $format = $this->format($raw);
        $info = @getimagesizefromstring($raw);
        if ($info === false) {
            $this->reject();
        }
        $width = (int) $info[0];
        $height = (int) $info[1];
        if ($width < 1 || $height < 1 || $width > self::MAX_EDGE || $height > self::MAX_EDGE || $width * $height > self::MAX_PIXELS) {
            $this->reject();
        }

        $image = @imagecreatefromstring($raw);
        if ($image === false) {
            $this->reject();
        }

        try {
            if (! imageistruecolor($image)) {
                imagepalettetotruecolor($image);
            }
            imagealphablending($image, false);
            imagesavealpha($image, true);
            ob_start();
            $encoded = match ($format) {
                'jpeg' => imagejpeg($image, null, 85),
                'png' => imagepng($image),
                'webp' => imagewebp($image, null, 85),
            };
            $clean = ob_get_clean();
        } finally {
            imagedestroy($image);
        }

        if ($encoded !== true || ! is_string($clean) || $clean === '' || strlen($clean) > 10 * 1024 * 1024) {
            $this->reject();
        }
        if (@getimagesizefromstring($clean) === false) {
            $this->reject();
        }

        $extension = $format === 'jpeg' ? 'jpg' : $format;
        $path = trim($directory, '/').'/'.Str::uuid().'.'.$extension;
        Storage::disk('local')->put($path, $clean);

        return [
            'path' => $path,
            'size' => strlen($clean),
            'original_name' => 'photo.'.$extension,
        ];
    }

    private function format(string $raw): string
    {
        if (str_starts_with($raw, "\xFF\xD8\xFF")) {
            return 'jpeg';
        }
        if (str_starts_with($raw, "\x89PNG\x0D\x0A\x1A\x0A")) {
            return 'png';
        }
        if (strlen($raw) >= 12 && str_starts_with($raw, 'RIFF') && substr($raw, 8, 4) === 'WEBP') {
            return 'webp';
        }

        $this->reject();
    }

    private function reject(): never
    {
        throw ValidationException::withMessages([
            'photo' => ['只能上传 JPG、PNG 或 WebP 图片'],
        ]);
    }
}
