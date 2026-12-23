'use client'

import { useState, useEffect, Suspense } from 'react'
import { useRouter, useParams, useSearchParams } from 'next/navigation'
import FatigueSelector from '@/components/record/FatigueSelector'
import SetRow, { type SetData } from '@/components/record/SetRow'
import { Plus, ChevronLeft, Trash2, X } from 'lucide-react'
import { useToast } from '@/hooks/useToast'
import Toast from '@/components/ui/Toast'
import CircleCheck from '@/components/ui/CircleCheck'
import type { UserExercise } from '@/types'
import CardioInputs, { cardioInputFrom, type CardioInputValue } from '@/components/record/CardioInputs'
import { parseCardioInput } from '@/lib/record/cardio'

type ExerciseSets = {
  exerciseId: string
  exerciseName: string
  isBodyweight: boolean
  enabled: boolean
  sets: SetData[]
  /** 有酸素運動の種目なら、時間・距離・消費カロリーの入力（2026-10-26）。セットの代わりに1回分を記録する */
  cardio?: CardioInputValue
}

type PreservedSet = {
  exercise_id: string
  set_number: number
  weight_kg: number
  reps: number
  rir: boolean
  is_warmup: boolean
  // 有酸素の記録は時間・距離・消費カロリーも引き継ぐ（落とすと別の種目を編集した時に消えてしまう）
  duration_seconds: number | null
  distance_km: number | null
  calories_kcal: number | null
}

function EditContent() {
  const router = useRouter()
  const { sessionId } = useParams<{ sessionId: string }>()
  const searchParams = useSearchParams()
  const filterExerciseId = searchParams.get('exerciseId')
  const mergeIds = searchParams.get('merge')?.split(',').filter(Boolean) ?? []
  const isFullEdit = !filterExerciseId

  const [trainedAt, setTrainedAt] = useState('')
  const [fatigueLevel, setFatigueLevel] = useState(3)
  const [memo, setMemo] = useState('')
  const [exerciseSets, setExerciseSets] = useState<ExerciseSets[]>([])
  const [preservedSets, setPreservedSets] = useState<PreservedSet[]>([])
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showAddModal, setShowAddModal] = useState(false)
  const [allExercises, setAllExercises] = useState<UserExercise[]>([])
  const [extraSessionIds, setExtraSessionIds] = useState<string[]>([])
  const { toast, showToast } = useToast()

  useEffect(() => {
    const load = async () => {
      const fetchIds = [sessionId, ...mergeIds]
      const [sessionRes, exercisesRes, ...extraRes] = await Promise.all([
        fetch(`/api/sessions/${sessionId}`),
        fetch('/api/exercises'),
        ...mergeIds.map(id => fetch(`/api/sessions/${id}`)),
      ])
      if (!sessionRes.ok) { router.back(); return }

      const { session } = await sessionRes.json()
      const { exercises } = await exercisesRes.json()
      setAllExercises(exercises ?? [])
      setExtraSessionIds(mergeIds)
      setTrainedAt(session.trained_at)
      setFatigueLevel(session.fatigue_level)
      setMemo(session.memo ?? '')

      // 追加セッションのセットを結合
      const extraSets = (
        await Promise.all(extraRes.map(r => r.ok ? r.json() : Promise.resolve({ session: null })))
      ).flatMap(d => d.session?.training_sets ?? [])

      const allSets: typeof session.training_sets = [
        ...(session.training_sets ?? []),
        ...extraSets,
      ]
      void fetchIds // suppress unused warning

      // 個別編集: 対象外の種目のセットを preserved として保持
      if (filterExerciseId) {
        const others = allSets
          .filter((s: { exercise_id: string }) => s.exercise_id !== filterExerciseId)
          .map((s: {
            exercise_id: string; set_number: number; weight_kg: number
            reps: number; rir: boolean; is_warmup: boolean
            duration_seconds: number | null; distance_km: number | string | null; calories_kcal: number | null
          }) => ({
            exercise_id: s.exercise_id,
            set_number: s.set_number,
            weight_kg: Number(s.weight_kg),
            reps: s.reps,
            rir: s.rir,
            is_warmup: s.is_warmup ?? false,
            duration_seconds: s.duration_seconds ?? null,
            distance_km: s.distance_km != null ? Number(s.distance_km) : null,
            calories_kcal: s.calories_kcal ?? null,
          }))
        setPreservedSets(others)
      }

      // 表示対象のセットをグループ化
      const targetSets = filterExerciseId
        ? allSets.filter((s: { exercise_id: string }) => s.exercise_id === filterExerciseId)
        : allSets

      const grouped = new Map<string, ExerciseSets>()
      for (const set of targetSets) {
        const exId = set.exercise_id
        const exName = set.user_exercises?.custom_name
          ?? set.user_exercises?.exercise_master?.name
          ?? '不明な種目'
        const isBodyweight =
          set.user_exercises?.is_bodyweight ||
          set.user_exercises?.exercise_master?.is_bodyweight ||
          false

        if (!grouped.has(exId)) {
          grouped.set(exId, { exerciseId: exId, exerciseName: exName, isBodyweight, enabled: true, sets: [] })
        }
        if (set.duration_seconds != null) {
          grouped.get(exId)!.cardio = cardioInputFrom(set)
          continue
        }
        grouped.get(exId)!.sets.push({
          set_number: set.set_number,
          weight_kg: String(set.weight_kg),
          reps: String(set.reps),
          rir: set.rir,
          is_warmup: set.is_warmup ?? false,
          done: true,
        })
      }

      const result = Array.from(grouped.values()).map(ex => ({
        ...ex,
        sets: ex.sets.sort((a, b) => a.set_number - b.set_number),
      }))
      setExerciseSets(result)
      setLoading(false)
    }
    load()
  }, [sessionId, filterExerciseId, router])

  const updateSet = (exIdx: number, setIdx: number, data: SetData) => {
    setExerciseSets(prev => {
      const next = [...prev]
      next[exIdx] = { ...next[exIdx], sets: next[exIdx].sets.map((s, i) => (i === setIdx ? data : s)) }
      return next
    })
  }

  const addSet = (exIdx: number) => {
    setExerciseSets(prev => {
      const next = [...prev]
      const lastSet = next[exIdx].sets[next[exIdx].sets.length - 1]
      next[exIdx] = {
        ...next[exIdx],
        sets: [...next[exIdx].sets, {
          set_number: next[exIdx].sets.length + 1,
          weight_kg: lastSet.weight_kg,
          reps: lastSet.reps,
          rir: false,
          is_warmup: false,
          done: true,
        }],
      }
      return next
    })
  }

  const deleteSet = (exIdx: number, setIdx: number) => {
    setExerciseSets(prev => {
      const next = [...prev]
      const newSets = next[exIdx].sets
        .filter((_, i) => i !== setIdx)
        .map((s, i) => ({ ...s, set_number: i + 1 }))
      next[exIdx] = { ...next[exIdx], sets: newSets }
      return next
    })
  }

  const toggleEnabled = (exIdx: number, value: boolean) => {
    setExerciseSets(prev => {
      const next = [...prev]
      next[exIdx] = { ...next[exIdx], enabled: value }
      return next
    })
  }

  const addExercise = (exercise: UserExercise) => {
    setExerciseSets(prev => [...prev, {
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      isBodyweight: exercise.is_bodyweight,
      enabled: true,
      sets: [{
        set_number: 1,
        weight_kg: '',
        reps: String(exercise.default_reps),
        rir: false,
        is_warmup: false,
        done: true,
      }],
    }])
    setShowAddModal(false)
  }

  const handleSave = async () => {
    setSaving(true)

    // 有酸素の種目は、時間・距離・消費カロリーの1回分にする
    const cardioSets = []
    for (const ex of exerciseSets.filter(e => e.enabled && e.cardio)) {
      const parsed = parseCardioInput(ex.cardio!)
      if (!parsed) {
        showToast(`${ex.exerciseName}の時間・距離・消費カロリーを確認してください`)
        setSaving(false)
        return
      }
      cardioSets.push({ exercise_id: ex.exerciseId, set_number: 1, weight_kg: 0, reps: 0, rir: false, is_warmup: false, ...parsed })
    }

    const editedSets = exerciseSets.filter(ex => ex.enabled && !ex.cardio).flatMap(ex =>
      ex.sets
        .filter(s => s.weight_kg !== '' && s.reps !== '')
        .map(s => ({
          exercise_id: ex.exerciseId,
          set_number: s.set_number,
          weight_kg: parseFloat(s.weight_kg),
          reps: parseInt(s.reps),
          rir: s.rir,
          is_warmup: s.is_warmup,
        }))
    )

    // 個別編集時: 編集対象外の種目のセットを合わせて送る
    const sets = [...editedSets, ...cardioSets, ...preservedSets]

    const res = await fetch(`/api/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trained_at: trainedAt, fatigue_level: fatigueLevel, memo, sets }),
    })

    if (res.ok) {
      // 複数セッションを1つに統合した場合、不要なセッションを削除
      await Promise.all(
        extraSessionIds.map(id =>
          fetch(`/api/sessions/${id}`, { method: 'DELETE' })
        )
      )
      showToast('保存しました')
      setTimeout(() => router.push('/history'), 800)
    } else {
      showToast('保存に失敗しました。再試行してください')
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm('この記録を削除しますか？')) return
    setDeleting(true)
    // 日単位の編集画面ではextraSessionIds(mergeで束ねた他種目のセッション)も
    // 合わせて削除しないと、先頭の種目しか消えない(2026-07-15、実機フィードバック対応)
    const results = await Promise.all(
      [sessionId, ...extraSessionIds].map(id =>
        fetch(`/api/sessions/${id}`, { method: 'DELETE' })
      )
    )
    if (results.every(res => res.ok)) {
      router.push('/history')
    } else {
      showToast('削除に失敗しました')
      setDeleting(false)
    }
  }

  // 編集画面から足せるのは筋トレの種目だけ（有酸素はホームの「種目を追加」から記録する）
  const addableExercises = allExercises.filter(
    ex => !ex.is_cardio && !exerciseSets.some(es => es.exerciseId === ex.id)
  )

  const singleExerciseEdit = !isFullEdit && exerciseSets.length === 1

  if (loading) {
    return (
      <div className="min-h-screen bg-white dark:bg-black px-6 pt-14 space-y-4">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-24 bg-zinc-50 dark:bg-zinc-950 rounded-2xl animate-pulse" />
        ))}
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white dark:bg-black">
      <div className="sticky top-0 bg-white dark:bg-black border-b border-zinc-100 dark:border-zinc-900 px-4 py-5 z-10 flex items-center gap-2">
        <button
          onClick={() => router.back()}
          className="p-1.5 -ml-1.5 text-zinc-400 hover:text-black dark:hover:text-white transition-colors"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-base font-semibold text-black dark:text-white truncate">
            {singleExerciseEdit ? exerciseSets[0].exerciseName : '記録を編集'}
          </h1>
        </div>
        <input
          type="date"
          value={trainedAt}
          max={new Date().toISOString().split('T')[0]}
          onChange={e => setTrainedAt(e.target.value)}
          className="text-sm text-zinc-500 dark:text-zinc-400 bg-transparent shrink-0 outline-none cursor-pointer"
        />
        <button
          onClick={handleDelete}
          disabled={deleting}
          className="p-1.5 text-zinc-400 hover:text-red-500 transition-colors shrink-0 disabled:opacity-40"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <div className="px-6 py-6 space-y-6 pb-32">
        <div>
          <h2 className="text-xs font-semibold text-zinc-400  mb-3">消耗度</h2>
          <FatigueSelector value={fatigueLevel} onChange={setFatigueLevel} />
        </div>

        {exerciseSets.map((ex, exIdx) => (
          <div key={ex.exerciseId} className={`space-y-3 transition-opacity ${ex.enabled ? 'opacity-100' : 'opacity-30'}`}>
            <div className="flex items-center gap-3">
              <CircleCheck
                checked={ex.enabled}
                onChange={v => toggleEnabled(exIdx, v)}
              />
              {!singleExerciseEdit && (
                <h2 className="text-base font-semibold text-black dark:text-white">{ex.exerciseName}</h2>
              )}
            </div>
            {ex.enabled && ex.cardio && (
              <CardioInputs
                value={ex.cardio}
                onChange={v => setExerciseSets(prev => prev.map((e, i) => (i === exIdx ? { ...e, cardio: v } : e)))}
                tracksDistance
              />
            )}
            {ex.enabled && !ex.cardio && (
              <>
                <div className="space-y-2.5">
                  {ex.sets.map((set, setIdx) => (
                    <SetRow
                      key={setIdx}
                      setData={set}
                      canDelete={ex.sets.length > 1}
                      isBodyweight={ex.isBodyweight}
                      onChange={data => updateSet(exIdx, setIdx, data)}
                      onDelete={() => deleteSet(exIdx, setIdx)}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => addSet(exIdx)}
                  className="flex w-fit self-start items-center gap-1.5 text-xs text-zinc-400 dark:text-zinc-500 hover:text-black dark:hover:text-white transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  セット追加
                </button>
              </>
            )}
          </div>
        ))}

        {/* 全体編集時のみ種目追加ボタンを表示 */}
        {isFullEdit && (
          <button
            onClick={() => setShowAddModal(true)}
            className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 text-sm text-zinc-400 dark:text-zinc-500 hover:border-black dark:hover:border-white hover:text-black dark:hover:text-white transition-colors"
          >
            <Plus className="w-4 h-4" />
            種目を追加
          </button>
        )}

        <div>
          <h2 className="text-xs font-semibold text-zinc-400  mb-2">メモ（任意）</h2>
          <textarea
            value={memo}
            onChange={e => setMemo(e.target.value)}
            rows={3}
            className="w-full px-4 py-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-black dark:text-white text-sm resize-none outline-none focus:border-black dark:focus:border-white transition-colors placeholder:text-zinc-300 dark:placeholder:text-zinc-700"
          />
        </div>
      </div>

      <div
        className="fixed left-0 right-0 px-6 pb-4 bg-linear-to-t from-white dark:from-black to-transparent pt-8"
        style={{ bottom: 'calc(4rem + env(safe-area-inset-bottom))' }}
      >
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full max-w-lg mx-auto block py-4 rounded-xl bg-black dark:bg-white text-white dark:text-black text-sm font-semibold disabled:opacity-40 transition-opacity shadow-lg"
        >
          {saving ? '更新中…' : '更新する'}
        </button>
      </div>

      {/* 種目追加モーダル */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ paddingBottom: 'calc(4rem + env(safe-area-inset-bottom))' }}>
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowAddModal(false)} />
          <div className="relative w-full max-w-lg bg-white dark:bg-zinc-950 rounded-t-2xl max-h-[70vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 dark:border-zinc-900">
              <h2 className="text-base font-semibold text-black dark:text-white">種目を追加</h2>
              <button onClick={() => setShowAddModal(false)}>
                <X className="w-5 h-5 text-zinc-400" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1 px-6 py-4">
              {addableExercises.length === 0 ? (
                <p className="text-center py-10 text-sm text-zinc-400">追加できる種目がありません</p>
              ) : (
                <div className="space-y-2">
                  {addableExercises.map(ex => (
                    <button
                      key={ex.id}
                      onClick={() => addExercise(ex)}
                      className="w-full flex items-center justify-between px-4 py-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors"
                    >
                      <span className="text-sm font-medium text-black dark:text-white">{ex.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  )
}

export default function EditSessionPage() {
  return (
    <Suspense>
      <EditContent />
    </Suspense>
  )
}
