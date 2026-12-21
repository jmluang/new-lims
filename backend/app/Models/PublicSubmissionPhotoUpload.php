<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

#[Fillable([
    'id',
    'path',
    'original_name',
    'size',
    'uploaded_ip',
    'expires_at',
    'claimed_at',
    'submission_id',
])]
class PublicSubmissionPhotoUpload extends Model
{
    public $incrementing = false;

    protected $keyType = 'string';

    public const RETENTION_HOURS = 24;

    public const PENDING_LIMIT_PER_IP = 40;

    protected function casts(): array
    {
        return [
            'expires_at' => 'datetime',
            'claimed_at' => 'datetime',
        ];
    }

    public function submission(): BelongsTo
    {
        return $this->belongsTo(PublicTestOrderSubmission::class, 'submission_id');
    }
}
