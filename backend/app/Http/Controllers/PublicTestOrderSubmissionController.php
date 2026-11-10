<?php

namespace App\Http\Controllers;

use App\Models\Customer;
use App\Models\PublicTestOrderSubmission;
use App\Services\Audit\AuditLogger;
use App\Services\TestOrders\TestOrderPayloadNormalizer;
use App\Services\TestOrders\VerifiedMiniAppPhone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;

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
        $samplePhotos = [];
        foreach ($validated['samples'] as $index => $sample) {
            $photos = $request->file("samples.{$index}.photos", []);
            $samplePhotos[$index] = is_array($photos) ? $photos : [$photos];
            unset($validated['samples'][$index]['photos']);
        }
        unset($validated['confirmation_signature']);
        $payload = $normalizer->normalize($validated);
        $customer = Customer::query()
            ->matchingPhone($this->normalizePhone($payload['client_phone'] ?? null))
            ->where('name', trim($payload['client_company']))
            ->orderBy('id')
            ->first();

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
        $this->storeConfirmationFiles($submission, $signature, $samplePhotos);
        $submission->refresh();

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
            'samples.*.photos' => ['nullable', 'array', 'max:10'],
            'samples.*.photos.*' => ['file', 'image', 'mimes:jpg,jpeg,png,webp', 'max:10240'],
        ];
    }

    /**
     * @param  array<int, array<int, UploadedFile>>  $samplePhotos
     */
    private function storeConfirmationFiles(
        PublicTestOrderSubmission $submission,
        ?UploadedFile $signature,
        array $samplePhotos,
    ): void {
        $updates = [];
        if ($signature instanceof UploadedFile) {
            $updates['confirmation_signature_path'] = $signature->store(
                "public-test-order-submissions/{$submission->id}",
                'local',
            );
        }

        $samples = $submission->samples ?? [];
        foreach ($samplePhotos as $index => $photos) {
            $stored = [];
            foreach ($photos as $photo) {
                if (! $photo instanceof UploadedFile) {
                    continue;
                }
                $stored[] = [
                    'path' => $photo->store("public-test-order-submissions/{$submission->id}/samples/{$index}", 'local'),
                    'original_name' => $photo->getClientOriginalName(),
                ];
            }
            if ($stored !== [] && isset($samples[$index]) && is_array($samples[$index])) {
                $samples[$index]['photos'] = $stored;
            }
        }
        if ($samples !== ($submission->samples ?? [])) {
            $updates['samples'] = $samples;
        }
        if ($updates !== []) {
            $submission->update($updates);
        }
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
