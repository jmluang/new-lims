<?php

namespace App\Http\Controllers;

use App\Models\Customer;
use App\Models\PublicSubmissionPhotoUpload;
use App\Models\PublicTestOrderSubmission;
use App\Services\Audit\AuditLogger;
use App\Services\TestOrders\PublicSubmissionImageSanitizer;
use App\Services\TestOrders\TestOrderPayloadNormalizer;
use App\Services\TestOrders\VerifiedMiniAppPhone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class PublicTestOrderSubmissionController extends Controller
{
    public function lookupCustomer(Request $request, VerifiedMiniAppPhone $miniAppPhone): JsonResponse
    {
        $phone = $miniAppPhone->fromToken($request->bearerToken());

        if ($phone === null) {
            return response()->json(['data' => null]);
        }

        $customers = Customer::query()
            ->matchingPhone($phone)
            ->with(['contacts' => fn ($query) => $query->where('status', 'active')])
            ->orderBy('id')
            ->limit(20)
            ->get()
            ->map(function (Customer $customer) use ($phone): array {
                $contact = $customer->contacts->firstWhere('phone', $phone)
                    ?? $customer->contacts->firstWhere('is_default', true);

                return [
                    'company' => $customer->name,
                    'address' => $customer->address,
                    'contact' => $contact?->name,
                ];
            })
            ->values();

        return response()->json(['data' => ['phone' => $phone, 'customers' => $customers]]);
    }

    public function store(
        Request $request,
        TestOrderPayloadNormalizer $normalizer,
        AuditLogger $auditLogger,
    ): JsonResponse {
        $validated = $request->validate($this->rules());
        $signature = $request->file('confirmation_signature');
        $photoIdsBySample = [];
        foreach ($validated['samples'] as $index => $sample) {
            $photoIdsBySample[$index] = array_values($sample['photo_ids'] ?? []);
            unset($validated['samples'][$index]['photo_ids']);
        }
        unset($validated['confirmation_signature']);
        $payload = $normalizer->normalize($validated);
        $customer = Customer::query()
            ->matchingPhone($this->normalizePhone($payload['client_phone'] ?? null))
            ->where('name', trim($payload['client_company']))
            ->orderBy('id')
            ->first();

        $submission = DB::transaction(function () use ($payload, $customer, $request, $signature, $photoIdsBySample): PublicTestOrderSubmission {
            $submission = PublicTestOrderSubmission::query()->create([
                'submission_no' => $this->generateSubmissionNo(),
                'matched_customer_id' => $customer?->id,
                'client_company' => $payload['client_company'],
                'client_address' => $payload['client_address'] ?? null,
                'client_contact' => $payload['client_contact'] ?? null,
                'client_phone' => $payload['client_phone'],
                'manufacturer_company' => $payload['manufacturer_company'] ?? null,
                'manufacturer_address' => $payload['manufacturer_address'] ?? null,
                'samples' => $payload['samples'],
                'status' => 'pending',
                'submitted_ip' => $request->ip(),
                'submitted_user_agent' => $request->userAgent(),
                'submitted_at' => now(),
            ]);
            $this->claimSamplePhotos($submission, $photoIdsBySample);
            $this->storeSignature($submission, $signature);

            return $submission->refresh();
        });

        $auditLogger->record(
            actor: null,
            action: 'public_test_order_submissions.create',
            module: 'public_test_order_submissions',
            subject: $submission,
            after: $this->serializeSubmission($submission),
        );

        return response()->json([
            'data' => $this->serializeSubmission($submission),
        ], 201);
    }

    /**
     * @return array<string, array<int, string>>
     */
    private function rules(): array
    {
        return [
            'client_company' => ['required', 'string', 'max:255'],
            'client_address' => ['nullable', 'string', 'max:255'],
            'client_contact' => ['nullable', 'string', 'max:255'],
            'client_phone' => ['required', 'string', 'max:64'],
            'manufacturer_company' => ['nullable', 'string', 'max:255'],
            'manufacturer_address' => ['nullable', 'string', 'max:255'],
            'confirmation_signature' => ['nullable', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:5120'],
            'samples' => ['required', 'array', 'min:1', 'max:20'],
            'samples.*.sample_name' => ['required', 'string', 'max:255'],
            'samples.*.specification' => ['nullable', 'string', 'max:255'],
            'samples.*.model' => ['nullable', 'string', 'max:255'],
            'samples.*.input_voltage' => ['nullable', 'string', 'max:255'],
            'samples.*.power' => ['nullable', 'string', 'max:255'],
            'samples.*.photo_ids' => ['nullable', 'array', 'max:10'],
            'samples.*.photo_ids.*' => ['uuid'],
        ];
    }

    public function storePhoto(Request $request): JsonResponse
    {
        $pendingCount = PublicSubmissionPhotoUpload::query()
            ->where('uploaded_ip', $request->ip())
            ->whereNull('claimed_at')
            ->count();
        if ($pendingCount >= PublicSubmissionPhotoUpload::PENDING_LIMIT_PER_IP) {
            throw ValidationException::withMessages([
                'photo' => ['未提交的照片过多，请稍后再传'],
            ]);
        }

        $validated = $request->validate([
            'photo' => ['required', 'file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ]);
        /** @var UploadedFile $photo */
        $photo = $validated['photo'];
        $id = (string) Str::uuid();
        $stored = app(PublicSubmissionImageSanitizer::class)->store(
            $photo,
            "public-test-order-submissions/pending/{$id}",
        );
        try {
            PublicSubmissionPhotoUpload::query()->create([
                'id' => $id,
                'path' => $stored['path'],
                'original_name' => $stored['original_name'],
                'size' => $stored['size'],
                'uploaded_ip' => $request->ip(),
                'expires_at' => now()->addHours(PublicSubmissionPhotoUpload::RETENTION_HOURS),
            ]);
        } catch (\Throwable $exception) {
            Storage::disk('local')->delete($stored['path']);
            throw $exception;
        }

        return response()->json(['data' => ['id' => $id]], 201);
    }

    public function destroyPhoto(Request $request, string $photo): JsonResponse
    {
        $upload = PublicSubmissionPhotoUpload::query()->find($photo);
        if ($upload instanceof PublicSubmissionPhotoUpload && $upload->claimed_at === null) {
            Storage::disk('local')->delete($upload->path);
            $upload->delete();
        }

        return response()->json(status: 204);
    }

    private function storeSignature(PublicTestOrderSubmission $submission, ?UploadedFile $signature): void
    {
        if (! $signature instanceof UploadedFile) {
            return;
        }

        $stored = app(PublicSubmissionImageSanitizer::class)->store(
            $signature,
            "public-test-order-submissions/{$submission->id}",
        );
        $submission->update([
            'confirmation_signature_path' => $stored['path'],
        ]);
    }

    /**
     * @param  array<int, array<int, string>>  $photoIdsBySample
     */
    private function claimSamplePhotos(PublicTestOrderSubmission $submission, array $photoIdsBySample): void
    {
        $ids = [];
        foreach ($photoIdsBySample as $sampleIds) {
            array_push($ids, ...$sampleIds);
        }
        if ($ids === []) {
            return;
        }
        if (count($ids) !== count(array_unique($ids))) {
            throw ValidationException::withMessages([
                'samples' => ['同一张照片不能重复使用'],
            ]);
        }

        $uploads = PublicSubmissionPhotoUpload::query()
            ->whereIn('id', $ids)
            ->lockForUpdate()
            ->get()
            ->keyBy('id');
        $samples = $submission->samples ?? [];
        foreach ($photoIdsBySample as $index => $sampleIds) {
            $stored = [];
            foreach ($sampleIds as $id) {
                $upload = $uploads->get($id);
                if (! $upload instanceof PublicSubmissionPhotoUpload || $upload->claimed_at !== null || $upload->expires_at->isPast()) {
                    throw ValidationException::withMessages([
                        "samples.{$index}.photo_ids" => ['有照片已失效，请重新上传'],
                    ]);
                }
                $stored[] = [
                    'path' => $this->moveClaimedPhoto($upload, $submission, $index),
                    'original_name' => $upload->original_name,
                ];
            }
            if ($stored !== [] && isset($samples[$index]) && is_array($samples[$index])) {
                $samples[$index]['photos'] = $stored;
            }
        }

        $submission->update(['samples' => $samples]);
        PublicSubmissionPhotoUpload::query()->whereIn('id', $ids)->update([
            'claimed_at' => now(),
            'submission_id' => $submission->id,
        ]);
    }

    private function moveClaimedPhoto(
        PublicSubmissionPhotoUpload $upload,
        PublicTestOrderSubmission $submission,
        int $index,
    ): string {
        $filename = basename($upload->path);
        $destination = "public-test-order-submissions/{$submission->id}/samples/{$index}/{$filename}";
        Storage::disk('local')->move($upload->path, $destination);
        $upload->update(['path' => $destination]);

        return $destination;
    }

    /**
     * @return array<string, mixed>
     */
    private function serializeSubmission(PublicTestOrderSubmission $submission): array
    {
        return [
            'id' => $submission->id,
            'submission_no' => $submission->submission_no,
            'client_company' => $submission->client_company,
            'client_phone' => $submission->client_phone,
            'samples_count' => count($submission->samples ?? []),
            'status' => $submission->status,
            'submitted_at' => $submission->submitted_at?->format('Y-m-d H:i:s'),
        ];
    }

    private function generateSubmissionNo(): string
    {
        do {
            $submissionNo = 'PUB'.now()->format('YmdHis').Str::upper(Str::random(6));
        } while (PublicTestOrderSubmission::query()->where('submission_no', $submissionNo)->exists());

        return $submissionNo;
    }

    private function normalizePhone(mixed $phone): string
    {
        return trim((string) $phone);
    }
}
