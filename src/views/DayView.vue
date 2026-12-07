<script setup lang="ts">
import { ref, onMounted, onUnmounted, reactive, watch, computed, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MarkdownEditor from '@/components/MarkdownEditor.vue'

import { useTimeoutPoll } from '@vueuse/core'
import { daysApi, insightsApi, tagsApi } from '@/api'
import { isCanceledRequest } from '@/api/client'
import { renderMarkdown } from '@/utils/markdown'
import trackablesApi from '@/api/trackables'
import trackableTypesApi from '@/api/trackable-types'
import { useUserStore } from '@/stores/user'
import { useUiStore } from '@/stores/ui'
import { useAiUsageStore } from '@/stores/aiUsage'
import useWorkspaceStore from '@/stores/workspace'
import { useAdjacentDays, useDeferredUploads, useShake, useDayDraft } from '@/composables'
import type {
  DayDetail,
  DayUpdate,
  Tag,
  ApiResponse,
  TrackableInDB,
  TrackableType,
  InsightInDB,
  ChatModelRef,
} from '@/types'
import type { DayTrackableProgressUpdate } from '@/types/day-trackable-progress'
import { getIcon } from '@/plugins/fontawesome'
import { dayTimestamp } from '@/utils/dates'
import { useLocation } from '@/composables'

import BaseBox from '@/components/ui/BaseBox.vue'
import ImageGallery from '@/components/ui/ImageGallery.vue'
import ModalWindow from '@/components/ModalWindow.vue'
import MainButton from '@/components/MainButton.vue'
import TagSelector from '@/components/day/TagSelector.vue'
import TrackableProgress from '@/components/day/TrackableProgress.vue'
import LocationAutocomplete from '@/components/ui/LocationAutocomplete.vue'
import DayImage from '@/components/day/DayImage.vue'
import BaseAutocomplete from '@/components/ui/BaseAutocomplete.vue'
import MediaBackground from '@/components/ui/MediaBackground.vue'
import AiProviderIcon from '@/components/ai/AiProviderIcon.vue'
import CopyButton from '@/components/ui/CopyButton.vue'

const { fetchCountries, fetchCities } = useLocation()

const tags = ref<Tag[]>([])
const isLoadingTags = ref(false)
const tagsError = ref<string | null>(null)

const fetchTags = async () => {
  isLoadingTags.value = true
  tagsError.value = null
  try {
    const response = await tagsApi.getTags()
    console.log('response: ', response)
    if (response.data) {
      tags.value = response.data
    }
  } catch (error) {
    console.error('Failed to fetch tags:', error)
    tagsError.value = 'Failed to load tags. Please try again later.'
  } finally {
    isLoadingTags.value = false
  }
}

const userStore = useUserStore()
const uiStore = useUiStore()
const aiUsageStore = useAiUsageStore()
const workspaceStore = useWorkspaceStore()
const { shakeElement } = useShake()
const route = useRoute()
const router = useRouter()

// vue-router only sets `back` for in-app navigation
const goBack = () => {
  if (window.history.state?.back) router.back()
  else router.push('/dashboard')
}

const background = computed(() => workspaceStore.backgrounds.day)

const { steps: daySteps } = useAdjacentDays()

uiStore.disableScroll = false

const day = ref<DayDetail>({
  timestamp: 0,
  description: '',
  mainImage: '',
  city: userStore.homeCity,
  tags: [],
  content: '',
  steps: 0,
  createdAt: '',
  updatedAt: '',
  images: [],
  trackableProgresses: [],
  starred: false,
  insights: [],
})

const showModal = ref(false)
const showMoreFields = ref(false)
const isSaving = ref(false)
const isAnalyzingDay = ref(false)
const ANALYSIS_POLL_MS = 3000
const ANALYSIS_TIMEOUT_MS = 120_000
let pendingAnalysis: {
  timestamp: number
  previousInsightIds: Set<string>
  deadline: number
} | null = null
const analysisState = computed<'none' | 'done' | 'changed' | 'locked'>(() => {
  if (day.value?.lockedByDigest) return 'locked'
  if (!day.value?.aiGeneratedAt) return 'none'
  return Date.parse(day.value.updatedAt) > Date.parse(day.value.aiGeneratedAt) ? 'changed' : 'done'
})
const canAnalyzeDay = computed(
  () =>
    !isAnalyzingDay.value &&
    dayExists.value &&
    !aiUsageStore.isOverBudget &&
    analysisState.value !== 'locked',
)
const analyzeDayLabel = computed(() =>
  isAnalyzingDay.value
    ? 'Analyzing…'
    : { none: 'Analyze Day', done: 'Analyzed', changed: 'Re-analyze', locked: 'Analyzed' }[
        analysisState.value
      ],
)
const analyzeDayTitle = computed(() => {
  if (!dayExists.value) return 'Save the day first'
  if (isAnalyzingDay.value) return 'Analyzing the day'
  if (analysisState.value === 'locked')
    return "This week's digest is built from this analysis, so it can't be redone"
  if (aiUsageStore.isOverBudget) return "This month's AI budget is used up"
  if (analysisState.value === 'done') return 'Analyzed. Tap to regenerate the insights'
  if (analysisState.value === 'changed') return 'Changed since the last analysis. Tap to re-analyze'
  return 'Analyze this day with AI'
})
const imageInput = ref<HTMLInputElement | null>(null)
const mainImageInput = ref<HTMLInputElement | null>(null)
const mainCameraInput = ref<HTMLInputElement | null>(null)
const additionalCameraInput = ref<HTMLInputElement | null>(null)
const dayExists = ref(false)
const showInsights = ref(false)
const showTrackables = ref(false)
const showScrollTop = ref(false)
const showGoToImages = ref(false)
const fullscreenImage = ref<string | null>(null)
const isMainImagePortrait = ref(false)

const onMainImageLoad = (event: Event) => {
  const img = event.target as HTMLImageElement
  if (!img.isConnected) return
  isMainImagePortrait.value = img.naturalHeight > img.naturalWidth
}

watch(
  () => day.value.mainImage,
  () => (isMainImagePortrait.value = false),
)

interface EditForm {
  mainImage: string
  images: string[]
  description: string
  content: string
  tags: Tag[]
  city: string
  country: string
  starred: boolean
  steps?: number
  // Store IDs for proper city search
  cityId?: string
  countryId?: string
  trackableProgresses: DayTrackableProgressUpdate[]
}

const editForm = reactive<EditForm>({
  mainImage: '',
  images: [],
  description: '',
  content: '',
  tags: [],
  city: '',
  country: '',
  starred: false,
  cityId: '',
  countryId: '',
  trackableProgresses: [],
})

const deferredUploads = useDeferredUploads()
const dayDraft = useDayDraft(day, editForm, deferredUploads)

const trackables = ref<TrackableInDB[]>([])
const isLoadingTrackables = ref(false)
const trackablesError = ref<string | null>(null)

const trackableTypes = ref<TrackableType[]>([])
const isLoadingTrackableTypes = ref(false)
const trackableTypesError = ref<string | null>(null)

const fetchTrackables = async () => {
  isLoadingTrackables.value = true
  trackablesError.value = null
  try {
    const response = await trackablesApi.getTrackables()
    trackables.value = response.data || []
  } catch (error) {
    console.error('Failed to fetch trackables:', error)
    trackablesError.value = 'Failed to load trackables. Please try again later.'
  } finally {
    isLoadingTrackables.value = false
  }
}

const fetchTrackableTypes = async () => {
  isLoadingTrackableTypes.value = true
  trackableTypesError.value = null
  try {
    const response = await trackableTypesApi.getTrackableTypes()
    trackableTypes.value = response.data || []
  } catch (error) {
    console.error('Failed to fetch trackable types:', error)
    trackableTypesError.value = 'Failed to load trackable types. Please try again later.'
  } finally {
    isLoadingTrackableTypes.value = false
  }
}

const selectedTrackableTypeId = ref('')
const newTrackableItemId = ref('')
const newTrackableValue = ref<number | null>(null)
const newTrackableDescription = ref('')
const trackableTypeSearchQuery = ref('')
const isTrackableTypeDropdownOpen = ref(false)
const trackableTypeInputRef = ref<HTMLInputElement | null>(null)

const trackableItemSearchQuery = ref('')
const isTrackableItemDropdownOpen = ref(false)
const trackableItemInputRef = ref<HTMLInputElement | null>(null)

const filteredTrackableTypes = computed(() => {
  const q = trackableTypeSearchQuery.value.trim().toLowerCase()
  if (!q) return trackableTypes.value
  return trackableTypes.value.filter((t) => (t.name || '').toLowerCase().includes(q))
})

const filteredTrackableItems = computed(() => {
  const q = trackableItemSearchQuery.value.trim().toLowerCase()
  const typeId = selectedTrackableTypeId.value
  let items = trackables.value

  if (typeId) items = items.filter((t) => t.typeId === typeId)
  if (!q) return items
  return items.filter((t) => (t.title || '').toLowerCase().includes(q))
})

const selectTrackableType = (t: TrackableType) => {
  selectedTrackableTypeId.value = t.id
  trackableTypeSearchQuery.value = t.name || ''
  isTrackableTypeDropdownOpen.value = false

  newTrackableItemId.value = ''
  trackableItemSearchQuery.value = ''
  isTrackableItemDropdownOpen.value = false
}

const selectTrackableItem = (t: TrackableInDB) => {
  newTrackableItemId.value = t.id
  trackableItemSearchQuery.value = t.title || ''
  isTrackableItemDropdownOpen.value = false
}

const onTrackableTypeDropdownShowUpdate = (v: boolean) => {
  isTrackableTypeDropdownOpen.value = v
}

const onTrackableItemDropdownShowUpdate = (v: boolean) => {
  isTrackableItemDropdownOpen.value = v
}

const addTrackableProgress = () => {
  if (!selectedTrackableTypeId.value) {
    shakeElement('trackable-type-select-container')
    return
  }

  if (trackableTypeSearchQuery.value.trim() && !filteredTrackableTypes.value.length) {
    shakeElement('trackable-type-select-container')
    return
  }

  const trackableItemId = newTrackableItemId.value
  if (!trackableItemId) {
    shakeElement('trackable-item-select-container')
    return
  }

  if (trackableItemSearchQuery.value.trim() && !filteredTrackableItems.value.length) {
    shakeElement('trackable-item-select-container')
    return
  }

  const value = Number(newTrackableValue.value)
  if (!Number.isFinite(value)) {
    shakeElement('trackable-value-container')
    return
  }

  editForm.trackableProgresses = editForm.trackableProgresses.filter(
    (p) => p.trackableItemId !== trackableItemId,
  )
  editForm.trackableProgresses.push({
    trackableItemId,
    value,
    description: newTrackableDescription.value || '',
  })

  newTrackableItemId.value = ''
  newTrackableValue.value = null
  newTrackableDescription.value = ''
  trackableItemSearchQuery.value = ''
  isTrackableItemDropdownOpen.value = false
}

const trackableTitle = (trackableItemId: string) =>
  trackables.value.find((t) => t.id === trackableItemId)?.title || 'Unknown trackable'

const removeTrackableProgress = (trackableItemId: string) => {
  editForm.trackableProgresses = editForm.trackableProgresses.filter(
    (p) => p.trackableItemId !== trackableItemId,
  )
}

const cancelEditTrackable = () => {
  if (newTrackableItemId.value && newTrackableValue.value !== null) {
    const existing = editForm.trackableProgresses.find(
      (x) => x.trackableItemId === newTrackableItemId.value,
    )
    if (!existing) {
      editForm.trackableProgresses.push({
        trackableItemId: newTrackableItemId.value,
        value: newTrackableValue.value,
        description: newTrackableDescription.value || '',
      })
    }
  }
  newTrackableItemId.value = ''
  trackableItemSearchQuery.value = ''
  isTrackableItemDropdownOpen.value = false
  selectedTrackableTypeId.value = ''
  trackableTypeSearchQuery.value = ''
  newTrackableValue.value = null
  newTrackableDescription.value = ''
}

const editTrackableProgress = (p: DayTrackableProgressUpdate) => {
  // If there's already an unsaved edit in the form, put it back into the list first
  if (newTrackableItemId.value && newTrackableValue.value !== null) {
    const existing = editForm.trackableProgresses.find(
      (x) => x.trackableItemId === newTrackableItemId.value,
    )
    if (!existing) {
      editForm.trackableProgresses.push({
        trackableItemId: newTrackableItemId.value,
        value: newTrackableValue.value,
        description: newTrackableDescription.value || '',
      })
    }
  }

  const item = trackables.value.find((t) => t.id === p.trackableItemId)
  if (!item) return

  const type = trackableTypes.value.find((t) => t.id === item.typeId)
  if (type) {
    selectedTrackableTypeId.value = type.id
    trackableTypeSearchQuery.value = type.name || ''
    isTrackableTypeDropdownOpen.value = false
  }

  newTrackableItemId.value = p.trackableItemId
  trackableItemSearchQuery.value = item.title || ''
  isTrackableItemDropdownOpen.value = false

  newTrackableValue.value = p.value
  newTrackableDescription.value = p.description || ''

  removeTrackableProgress(p.trackableItemId)
}

// Arrays are copied so that editing the form never mutates the saved day.
const formFromDay = (source: DayDetail): EditForm => ({
  mainImage: source.mainImage || '',
  images: [...(source.images || [])],
  description: source.description || '',
  content: source.content || '',
  tags: [...(source.tags || [])],
  city: source.city?.name || '',
  country: source.city?.country?.name || '',
  cityId: source.city?.id || '',
  countryId: source.city?.country?.id || '',
  starred: source.starred || false,
  steps: source.steps || 0,
  trackableProgresses: (source.trackableProgresses || []).flatMap((byType) =>
    (byType.progresses || []).map((p) => ({
      trackableItemId: p.trackableItem.id,
      value: p.value,
      description: p.description || '',
    })),
  ),
})

const resetEditForm = () => {
  Object.assign(editForm, formFromDay(day.value))
}

const isFormDirty = computed(() => {
  const saved = formFromDay(day.value)
  return (Object.keys(saved) as (keyof EditForm)[]).some(
    (key) => JSON.stringify(editForm[key]) !== JSON.stringify(saved[key]),
  )
})

watch(() => day.value, resetEditForm, { immediate: true, deep: true })

const date = computed(() => {
  if (!day.value?.timestamp) return ''

  const newDate = new Date(day.value.timestamp * 1000)
  return newDate.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
})

const toggleStarred = async () => {
  if (!day.value) return

  try {
    const updatedDay = { ...day.value, starred: !day.value.starred }
    await daysApi.toggleStarred(day.value.timestamp)
    day.value.starred = updatedDay.starred
    uiStore.showToast(updatedDay.starred ? 'Starred' : 'Unstarred', 'success')
  } catch (error) {
    console.error('Error toggling star:', error)
    uiStore.showToast((error as { msg?: string })?.msg || 'Failed to update the star', 'error')
  }
}

const analyzeDay = async () => {
  if (!day.value?.timestamp || isAnalyzingDay.value) return

  if (!dayExists.value) {
    uiStore.showToast('Save the day first, then analyze it', 'error')
    return
  }

  if (!canAnalyzeDay.value) {
    uiStore.showToast(analyzeDayTitle.value, 'error')
    return
  }

  const force = analysisState.value === 'done'
  if (
    force &&
    !(await uiStore.confirm({
      title: 'Regenerate insights?',
      message: "The day hasn't changed since it was analyzed. This runs the AI again.",
      confirmLabel: 'Regenerate',
      tone: 'neutral',
    }))
  )
    return

  const { timestamp } = day.value
  const previousInsightIds = new Set(day.value.insights?.map((insight) => insight.id))
  isAnalyzingDay.value = true
  try {
    await daysApi.analyzeDay(timestamp, force)
    uiStore.showToast('Analyzing the day. Insights will appear shortly.', 'success')
    if (routeTimestamp() !== timestamp) {
      isAnalyzingDay.value = false
      return
    }
    pendingAnalysis = {
      timestamp,
      previousInsightIds,
      deadline: Date.now() + ANALYSIS_TIMEOUT_MS,
    }
    analysisPoll.resume()
  } catch (error) {
    console.error('Error analyzing day:', error)
    const { code, msg } = error as Partial<ApiResponse>
    uiStore.showToast(msg || 'Failed to analyze the day', 'error')
    if (code === 429) void aiUsageStore.fetchUsage()
    if (code === 409) day.value.lockedByDigest = true
    isAnalyzingDay.value = false
  }
}

const stopWaitingForAnalysis = () => {
  pendingAnalysis = null
  analysisPoll.pause()
  isAnalyzingDay.value = false
}

const checkAnalysis = async () => {
  const pending = pendingAnalysis
  if (!pending) return
  if (Date.now() > pending.deadline) {
    stopWaitingForAnalysis()
    uiStore.showToast('The analysis is taking longer than usual. Check back later.', 'info')
    return
  }
  try {
    const { data: insights } = await insightsApi.getInsights({ timestamp: pending.timestamp })
    const newestId = insights?.[0]?.id
    if (pendingAnalysis !== pending || !newestId || pending.previousInsightIds.has(newestId)) return
    const { data } = await daysApi.getDayDetail(pending.timestamp)
    if (pendingAnalysis !== pending) return
    if (data) Object.assign(day.value, data)
    stopWaitingForAnalysis()
    uiStore.showToast('Insights are ready', 'success')
  } catch (error) {
    if (isCanceledRequest(error)) stopWaitingForAnalysis()
  }
}

const analysisPoll = useTimeoutPoll(checkAnalysis, ANALYSIS_POLL_MS, { immediate: false })

const handleModalClose = () => {
  showModal.value = false
}

const handleModalOpen = () => {
  showModal.value = true
  onModalOpen()
}

const isConfirmingDiscard = ref(false)

const discardChanges = () => {
  resetEditForm()
  deferredUploads.release()
  dayDraft.clear()
  showModal.value = false
}

const requestDiscard = async () => {
  if (window.matchMedia('(min-width: 768px)').matches) {
    isConfirmingDiscard.value = true
    return
  }
  const ok = await uiStore.confirm({
    title: 'Discard changes?',
    message: 'Your edits to this day will be reverted to the last saved version.',
    confirmLabel: 'Discard',
    cancelLabel: 'Keep editing',
  })
  if (ok) discardChanges()
}

watch(showModal, (open) => {
  if (open) showMoreFields.value = false
  isConfirmingDiscard.value = false
})

const moreFieldsSection = ref<HTMLElement | null>(null)

const scrollToMoreFields = () => {
  moreFieldsSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

const handleDiscuss = (item: InsightInDB, type: 'insight' | 'suggestion') => {
  console.log(`Discuss ${type}:`, item)
  uiStore.showToast(`Discuss feature coming soon for ${type}`, 'info')
}

const insightCopyText = (item: InsightInDB) => `${item.description}\n\n${item.content}`

const dayObservations = computed(
  () => day.value.insights?.filter((item) => item.kind === 'observation') ?? [],
)
const daySuggestions = computed(
  () => day.value.insights?.filter((item) => item.kind === 'suggestion') ?? [],
)

// A day's items all come from one run, so the first one names the author.
const dayAuthorModel = computed<ChatModelRef | null>(
  () => day.value.insights?.[0]?.chatModel ?? null,
)

const scrollToTop = () => {
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

const goToImages = () => {
  const imagesSection = document.getElementById('images-section')
  if (imagesSection) {
    imagesSection.scrollIntoView({ behavior: 'smooth' })
  }
}

const openImageFullscreen = (src?: string) => {
  const image = src || day.value?.mainImage
  if (!image) return
  fullscreenImage.value = image
}

const closeImageFullscreen = () => {
  fullscreenImage.value = null
}

const handleKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Escape' && fullscreenImage.value) {
    closeImageFullscreen()
  }
}

const handleScroll = () => {
  const scrollPosition = window.scrollY
  showScrollTop.value = scrollPosition > 200
  showGoToImages.value = scrollPosition > 200
}

const saveDay = async () => {
  if (!day.value) return

  if (!editForm.countryId) {
    shakeElement('country-input-container')
    return
  }

  if (!editForm.cityId) {
    shakeElement('city-input-container')
    return
  }

  isSaving.value = true

  try {
    try {
      await commitStagedImages()
    } catch (error) {
      console.error('Error uploading images:', error)
      uiStore.showToast(`Could not upload images: ${(error as Error)?.message || error}`, 'error')
      return
    }

    const dayPayload = {
      mainImage: editForm.mainImage,
      images: editForm.images,
      description: editForm.description || undefined,
      content: editForm.content,
      tags: editForm.tags.map((tag) => tag.id),
      cityId: editForm.cityId,
      starred: editForm.starred,
      trackableProgresses: editForm.trackableProgresses.map((p) => ({
        trackableItemId: p.trackableItemId,
        value: p.value,
        description: p.description || '',
      })),
    }

    try {
      if (dayExists.value) {
        const updateData: DayUpdate = dayPayload
        await daysApi.updateDay(day.value.timestamp, updateData)
      } else {
        await daysApi.createDay(day.value.timestamp, {
          cityId: dayPayload.cityId || '',
          description: dayPayload.description,
          content: dayPayload.content,
          steps: editForm.steps || 0,
          mainImage: dayPayload.mainImage,
          images: dayPayload.images,
          tags: dayPayload.tags,
          trackableProgresses: dayPayload.trackableProgresses,
        })
        dayExists.value = true
      }
      dayDraft.clear()

      const response = await daysApi.getDayDetail(day.value.timestamp)
      const dayData = (response as unknown as ApiResponse<DayDetail>).data
      if (dayData) {
        Object.assign(day.value, dayData)
      }

      await fetchTags()

      uiStore.showToast('Day saved', 'success')
      showModal.value = false
    } catch (error) {
      console.error('Error saving day:', error)
      uiStore.showToast((error as { msg?: string })?.msg || 'Could not save the day', 'error')
    }
  } finally {
    isSaving.value = false
  }
}

const adjustTextareaHeight = (eventOrElement: Event | HTMLTextAreaElement) => {
  const textarea =
    eventOrElement instanceof Event
      ? (eventOrElement.target as HTMLTextAreaElement)
      : eventOrElement
  textarea.style.height = 'auto'
  textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`
}

const onModalOpen = () => {
  nextTick(() => {
    const textarea = document.querySelector('.content-textarea') as HTMLTextAreaElement
    if (textarea) {
      adjustTextareaHeight(textarea)
    }
  })
}

const triggerImageUpload = () => {
  imageInput.value?.click()
}

// Written back one by one, so a retry after a partial failure doesn't upload the rest again.
const commitStagedImages = async () => {
  if (editForm.mainImage) editForm.mainImage = await deferredUploads.commit(editForm.mainImage)

  const results = await Promise.allSettled(
    editForm.images.map((src) => deferredUploads.commit(src)),
  )
  editForm.images = results.map((result, index) =>
    result.status === 'fulfilled' ? result.value : editForm.images[index],
  )
  const failure = results.find((result) => result.status === 'rejected')
  if (failure) throw failure.reason
}

const handleMainImageUpload = async (event: Event) => {
  const input = event.target as HTMLInputElement
  if (!input.files || !input.files[0]) return

  try {
    editForm.mainImage = await deferredUploads.stage({
      file: input.files[0],
      intent: 'day_main',
      dayTimestamp: day.value.timestamp,
    })
  } catch (error) {
    uiStore.showToast((error as Error).message, 'error')
  }
}

const handleImageUpload = async (event: Event) => {
  const input = event.target as HTMLInputElement
  if (!input.files) return

  const results = await Promise.allSettled(
    Array.from(input.files).map((file) =>
      deferredUploads.stage({ file, intent: 'day_image', dayTimestamp: day.value.timestamp }),
    ),
  )
  const previews = results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  )
  editForm.images = [...editForm.images, ...previews]

  const failure = results.find((result) => result.status === 'rejected')
  if (failure) uiStore.showToast((failure.reason as Error).message, 'error')
}

const removeImage = (index: number) => {
  editForm.images.splice(index, 1)
}

const routeTimestamp = () =>
  dayTimestamp(Number(route.params.year), Number(route.params.month), Number(route.params.day))

const loadDay = async () => {
  const timestamp = routeTimestamp()

  try {
    const result = await daysApi.getDayDetail(timestamp)
    // Stepping through days quickly can land an older response last.
    if (routeTimestamp() !== timestamp) return

    if (result.data) {
      day.value = result.data
      dayExists.value = true
      resetEditForm()
      return
    }
  } catch {
    if (routeTimestamp() !== timestamp) return
    const defaultCity = userStore.homeCity

    day.value = {
      timestamp,
      description: '',
      mainImage: '',
      city: defaultCity,
      tags: [],
      content: '',
      steps: 0,
      createdAt: '',
      updatedAt: '',
      images: [],
      trackableProgresses: [],
      starred: false,
      insights: [],
    }
    dayExists.value = false

    editForm.city = defaultCity.name
    editForm.cityId = defaultCity.id
    editForm.country = defaultCity.country.name
    editForm.countryId = defaultCity.country.id

    showModal.value = true
  }
}

const restoreDraft = async () => {
  await nextTick()
  if (await dayDraft.restore()) {
    handleModalOpen()
    uiStore.showToast('Restored unsaved changes', 'info')
  }
}

// The route reuses this component when only the date changes, as the day arrows do.
watch(
  () => (route.name === 'day' ? routeTimestamp() : null),
  async (timestamp, previous) => {
    if (timestamp == null || previous == null) return
    stopWaitingForAnalysis()
    showModal.value = false
    fullscreenImage.value = null
    await loadDay()
    await restoreDraft()
  },
)

onMounted(async () => {
  await Promise.all([
    fetchTags(),
    fetchTrackableTypes(),
    fetchTrackables(),
    loadDay(),
    aiUsageStore.fetchUsage(),
  ])
  await restoreDraft()
  window.addEventListener('scroll', handleScroll)
  window.addEventListener('keydown', handleKeydown)
  handleScroll() // Check initial scroll position
})

onUnmounted(() => {
  window.removeEventListener('scroll', handleScroll)
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <div class="relative min-h-dvh w-full overflow-x-hidden">
    <MediaBackground
      :src="background.url ?? null"
      :is-video="background.isVideo"
      :poster-url="background.posterUrl"
      :placeholder="background.placeholder"
      container-class="fixed inset-0 z-0 brightness-75"
    />

    <div class="relative z-10 pt-24 pb-24 px-4 max-w-2xl mx-auto w-full space-y-6">
      <div class="relative flex flex-wrap md:flex-nowrap items-center justify-between gap-3 mb-6">
        <!-- Outside the column, level with the header; the bottom nav carries these on mobile -->
        <button
          v-for="step in daySteps"
          :key="step.key"
          type="button"
          class="hidden md:flex absolute top-1/2 -translate-y-1/2 size-9 lg:size-11 items-center justify-center rounded-full bg-white/10 text-white transition-colors enabled:hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed"
          :class="step.key === 'previous' ? 'right-full mr-2 lg:mr-3' : 'left-full ml-2 lg:ml-3'"
          :disabled="!step.to"
          :aria-label="step.label"
          :title="step.to ? step.label : `No ${step.label.toLowerCase()} written`"
          @click="step.to && router.push(step.to)"
        >
          <font-awesome-icon :icon="step.icon" class="text-lg" />
        </button>
        <h1 class="basis-full md:basis-auto text-2xl font-bold text-white min-w-0">
          {{ day.timestamp ? date : 'Loading...' }}
        </h1>
        <button
          type="button"
          class="md:hidden size-11 shrink-0 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors text-white"
          aria-label="Back"
          @click="goBack"
        >
          <font-awesome-icon icon="chevron-left" class="text-xl" />
        </button>
        <div class="flex items-center gap-3 ml-auto shrink-0">
          <button
            @click="toggleStarred"
            class="size-11 flex items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors"
            :class="{ 'text-yellow-400': day.starred, 'text-white/60': !day.starred }"
            :aria-label="day.starred ? 'Remove from favorites' : 'Add to favorites'"
            :aria-pressed="!!day.starred"
            :title="day.starred ? 'Remove from favorites' : 'Add to favorites'"
          >
            <font-awesome-icon :icon="day.starred ? 'star' : ['far', 'star']" class="text-xl" />
          </button>

          <button
            type="button"
            class="relative size-11 flex items-center justify-center md:inline-block md:size-auto md:p-2.5 rounded-full transition-colors whitespace-nowrap"
            :class="[
              analysisState === 'done'
                ? 'bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-200'
                : 'bg-white/10 hover:bg-white/20 text-white/80',
              { 'opacity-50 cursor-not-allowed': !canAnalyzeDay },
            ]"
            :aria-disabled="!canAnalyzeDay"
            :aria-label="analyzeDayTitle"
            :title="analyzeDayTitle"
            @click="analyzeDay"
          >
            <font-awesome-icon v-if="isAnalyzingDay" icon="spinner" spin class="text-xl" />
            <font-awesome-icon v-else-if="analysisState === 'locked'" icon="lock" class="text-xl" />
            <font-awesome-icon v-else-if="analysisState === 'done'" icon="check" class="text-xl" />
            <font-awesome-icon v-else icon="wand-magic-sparkles" class="text-xl" />
            <span class="hidden md:inline ml-1">{{ analyzeDayLabel }}</span>
            <span
              v-if="analysisState === 'changed'"
              class="absolute top-1 right-1 size-2.5 rounded-full bg-amber-400 ring-2 ring-black/40"
              aria-hidden="true"
            />
          </button>

          <MainButton
            type="button"
            variant="primary"
            size="sm"
            @click="handleModalOpen"
            class="!px-4 !py-2.5 bg-blue-600"
          >
            <font-awesome-icon icon="pen" class="mr-2" />
            Edit Day
          </MainButton>
        </div>
      </div>

      <div class="space-y-6">
        <BaseBox class="p-0 overflow-hidden">
          <div
            class="relative w-full group"
            :class="[
              isMainImagePortrait ? 'aspect-4/5 max-h-[75vh]' : 'aspect-video',
              { 'cursor-pointer': day.mainImage },
            ]"
            :role="day.mainImage ? 'button' : undefined"
            :tabindex="day.mainImage ? 0 : undefined"
            :aria-label="day.mainImage ? 'View image fullscreen' : undefined"
            @click="openImageFullscreen()"
            @keydown.enter="openImageFullscreen()"
            @keydown.space.prevent="openImageFullscreen()"
          >
            <DayImage
              v-if="day.mainImage"
              :src="day.mainImage"
              class="w-full h-full object-cover rounded-2xl transition-transform duration-300 group-hover:scale-102"
              :alt="day.city?.name || 'Day image'"
              @load="onMainImageLoad"
            />
            <div v-else class="w-full h-full flex items-center justify-center text-white/30">
              <font-awesome-icon icon="image" class="text-4xl" />
            </div>

            <div
              v-if="day.mainImage"
              class="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-all duration-300 flex items-center justify-center opacity-0 group-hover:opacity-100"
            >
              <div
                class="bg-white/10 backdrop-blur-md px-4 py-2 rounded-lg flex items-center gap-2"
              >
                <font-awesome-icon icon="expand" class="text-white" />
                <span class="text-white text-sm font-medium">View Image Fullscreen</span>
              </div>
            </div>
          </div>
        </BaseBox>

        <div v-if="day.tags?.length" class="flex flex-wrap justify-center gap-4">
          <span
            v-for="tag in day.tags"
            :key="tag.id"
            class="text-white backdrop-blur-lg px-3 py-1.5 rounded-lg text-sm font-medium flex items-center gap-2"
            :style="{
              boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
              border: '1px solid rgba(255,255,255,0.2)',
            }"
          >
            <font-awesome-icon
              v-if="tag.icon"
              :icon="getIcon(tag.icon)"
              :style="{ color: tag.color || undefined }"
            />
            {{ tag.name }}
          </span>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            class="backdrop-blur-lg bg-white/5 rounded-xl p-4 border border-white/10 hover:bg-white/10 transition-all duration-300 hover:shadow-lg hover:shadow-black/20"
          >
            <div class="flex items-center gap-3">
              <div class="p-2 bg-white/10 rounded-lg">
                <font-awesome-icon icon="flag" class="text-white/80 text-lg" />
              </div>
              <div>
                <h3 class="text-white/60 text-xs font-medium uppercase tracking-wider mb-1">
                  Country
                </h3>
                <p class="text-white/90 font-medium text-lg">
                  {{ day.city?.country?.name || 'Not specified' }}
                </p>
              </div>
            </div>
          </div>
          <div
            class="backdrop-blur-lg bg-white/5 rounded-xl p-4 border border-white/10 hover:bg-white/10 transition-all duration-300 hover:shadow-lg hover:shadow-black/20"
          >
            <div class="flex items-center gap-3">
              <div class="p-2 bg-white/10 rounded-lg">
                <font-awesome-icon icon="city" class="text-white/80 text-lg" />
              </div>
              <div>
                <h3 class="text-white/60 text-xs font-medium uppercase tracking-wider mb-1">
                  City
                </h3>
                <p class="text-white/90 font-medium text-lg">
                  {{ day.city?.name || 'Not specified' }}
                </p>
              </div>
            </div>
          </div>
        </div>

        <BaseBox>
          <h3 class="text-white/70 text-sm font-medium mb-3">Description</h3>
          <p class="text-white">{{ day.description || 'No description' }}</p>
        </BaseBox>

        <BaseBox>
          <div class="flex items-center justify-between gap-3 mb-3">
            <h3 class="text-white/70 text-sm font-medium">Content</h3>
            <CopyButton
              v-if="day.content"
              :text="day.content"
              label="Copy content"
              class="-my-2 md:-my-1"
            />
          </div>
          <div class="prose prose-invert max-w-none leading-normal">
            <div v-if="day.content" v-html="renderMarkdown(day.content)"></div>
            <p v-else class="text-white/50">No content</p>
          </div>
        </BaseBox>

        <BaseBox class="mb-8">
          <button
            @click="showTrackables = !showTrackables"
            class="w-full min-h-11 md:min-h-0 flex items-center justify-between text-left group"
          >
            <h3
              class="text-white/70 text-sm font-medium group-hover:text-white/90 transition-colors"
            >
              View Trackable Progress
            </h3>
            <font-awesome-icon
              :icon="showTrackables ? 'chevron-up' : 'chevron-down'"
              class="text-white/50 group-hover:text-white/70 transition-colors"
            />
          </button>

          <Transition
            name="accordion"
            enter-active-class="transition-all duration-300 ease-out"
            leave-active-class="transition-all duration-300 ease-in"
            enter-from-class="max-h-0 opacity-0 overflow-hidden"
            enter-to-class="max-h-[2000px] opacity-100 overflow-visible"
            leave-from-class="max-h-[2000px] opacity-100 overflow-visible"
            leave-to-class="max-h-0 opacity-0 overflow-hidden"
          >
            <div v-show="showTrackables" class="mt-4 space-y-4">
              <div v-for="progress in day.trackableProgresses" :key="progress.type.id">
                <TrackableProgress :progress="progress" />
              </div>
              <div v-if="!day.trackableProgresses?.length" class="text-white/50 text-sm">
                No trackable progress for this day
              </div>

              <div class="flex justify-center mt-4 pt-4 border-t border-white/10">
                <button
                  @click="showTrackables = false"
                  class="px-4 py-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-lg transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] border border-white/20 shadow-lg cursor-pointer"
                >
                  <font-awesome-icon icon="chevron-up" class="mr-2" />
                  Collapse Section
                </button>
              </div>
            </div>
          </Transition>
        </BaseBox>

        <BaseBox class="mb-8">
          <button
            @click="showInsights = !showInsights"
            class="w-full min-h-11 md:min-h-0 grid grid-cols-[1fr_auto] md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 text-left group"
          >
            <h3
              class="col-start-1 row-start-1 text-white/70 text-sm font-medium group-hover:text-white/90 transition-colors"
            >
              View Insights
            </h3>
            <span
              v-if="dayAuthorModel"
              class="col-span-2 row-start-2 justify-self-center md:col-span-1 md:col-start-2 md:row-start-1 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-sm text-white/85"
            >
              <AiProviderIcon :provider="dayAuthorModel.provider" class="text-sm" />
              {{ dayAuthorModel.label }}
            </span>
            <font-awesome-icon
              :icon="showInsights ? 'chevron-up' : 'chevron-down'"
              class="col-start-2 row-start-1 md:col-start-3 justify-self-end text-white/50 group-hover:text-white/70 transition-colors"
            />
          </button>

          <Transition
            name="accordion"
            enter-active-class="transition-all duration-300 ease-out"
            leave-active-class="transition-all duration-300 ease-in"
            enter-from-class="max-h-0 opacity-0 overflow-hidden"
            enter-to-class="max-h-[2000px] opacity-100 overflow-visible"
            leave-from-class="max-h-[2000px] opacity-100 overflow-visible"
            leave-to-class="max-h-0 opacity-0 overflow-hidden"
          >
            <div v-show="showInsights" class="mt-6 space-y-6">
              <div v-if="dayObservations.length">
                <h4
                  class="text-white/80 text-lg font-medium mb-3 flex items-center gap-2 justify-center"
                >
                  <font-awesome-icon icon="lightbulb" class="text-yellow-400" />
                  Insights
                </h4>
                <div class="text-white/40 text-xs text-center mb-3 italic touch:hidden">
                  <font-awesome-icon icon="info-circle" class="mr-1" />
                  Hover over insights to reveal Copy and Discuss
                </div>
                <div class="space-y-3">
                  <div
                    v-for="insight in dayObservations"
                    :key="insight.id"
                    class="bg-white/5 rounded-lg p-4 border border-white/10 hover:bg-white/10 transition-all relative group"
                  >
                    <div class="flex items-start gap-3">
                      <font-awesome-icon
                        v-if="insight.icon"
                        :icon="[insight.icon.style || 'fas', insight.icon.name]"
                        class="text-yellow-400 mt-1 flex-shrink-0"
                      />
                      <div class="flex-1 min-w-0 pr-10 md:pr-8">
                        <h5 class="text-white font-medium mb-2">{{ insight.description }}</h5>
                        <div class="prose prose-invert max-w-none text-sm text-white/80">
                          <div v-html="renderMarkdown(insight.content)"></div>
                        </div>
                      </div>
                    </div>
                    <CopyButton
                      :text="insightCopyText(insight)"
                      label="Copy insight"
                      class="absolute top-2 right-2 md:top-3 md:right-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                    />
                    <button
                      class="absolute bottom-[-20px] right-[-20px] px-4 py-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-lg opacity-0 group-hover:opacity-100 group-hover:bottom-3 group-hover:right-3 transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] z-10 border border-white/20 shadow-lg touch:static touch:mt-3 touch:ml-auto touch:block touch:w-fit touch:opacity-100"
                      @click="handleDiscuss(insight, 'insight')"
                    >
                      <font-awesome-icon icon="comments" class="mr-2" />
                      Discuss
                    </button>
                  </div>
                </div>
              </div>
              <div v-else class="text-white/50 text-sm">No insights available for this day</div>

              <div v-if="daySuggestions.length">
                <h4
                  class="text-white/80 text-lg font-medium mb-3 flex items-center gap-2 justify-center"
                >
                  <font-awesome-icon icon="magic" class="text-purple-400" />
                  Suggestions
                </h4>
                <div class="text-white/40 text-xs text-center mb-3 italic touch:hidden">
                  <font-awesome-icon icon="info-circle" class="mr-1" />
                  Hover over suggestions to reveal Copy and Discuss
                </div>
                <div class="space-y-3">
                  <div
                    v-for="suggestion in daySuggestions"
                    :key="suggestion.id"
                    class="bg-white/5 rounded-lg p-4 border border-white/10 hover:bg-white/10 transition-all relative group"
                  >
                    <div class="flex items-start gap-3">
                      <font-awesome-icon
                        v-if="suggestion.icon"
                        :icon="[suggestion.icon.style || 'fas', suggestion.icon.name]"
                        class="text-purple-400 mt-1 flex-shrink-0"
                      />
                      <div class="flex-1 min-w-0 pr-10 md:pr-8">
                        <h5 class="text-white font-medium mb-2">{{ suggestion.description }}</h5>
                        <div class="prose prose-invert max-w-none text-sm text-white/80">
                          <div v-html="renderMarkdown(suggestion.content)"></div>
                        </div>
                      </div>
                    </div>
                    <CopyButton
                      :text="insightCopyText(suggestion)"
                      label="Copy suggestion"
                      class="absolute top-2 right-2 md:top-3 md:right-3 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                    />
                    <button
                      class="absolute bottom-[-20px] right-[-20px] px-4 py-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-lg opacity-0 group-hover:opacity-100 group-hover:bottom-3 group-hover:right-3 transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] z-10 border border-white/20 shadow-lg touch:static touch:mt-3 touch:ml-auto touch:block touch:w-fit touch:opacity-100"
                      @click="handleDiscuss(suggestion, 'suggestion')"
                    >
                      <font-awesome-icon icon="comments" class="mr-2" />
                      Discuss
                    </button>
                  </div>
                </div>
              </div>
              <div v-else class="text-white/50 text-sm">No suggestions available for this day</div>

              <div class="flex justify-center mt-6 pt-4 border-t border-white/10">
                <button
                  @click="showInsights = false"
                  class="px-4 py-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-lg transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] border border-white/20 shadow-lg"
                >
                  <font-awesome-icon icon="chevron-up" class="mr-2" />
                  Collapse Section
                </button>
              </div>
            </div>
          </Transition>
        </BaseBox>

        <div id="images-section">
          <h3 class="text-white/70 text-sm font-medium">Images</h3>
          <div class="bg-white/10 backdrop-blur-lg rounded-2xl p-4">
            <ImageGallery
              :images="day?.images || []"
              :alt="day.city?.name || 'Day image'"
              basePath=""
            />
          </div>
        </div>

        <ModalWindow
          v-model="showModal"
          maxWidth="2xl"
          eyebrow="Edit day"
          :title="date"
          :busy="isSaving"
          :close-on-esc="!fullscreenImage"
          @close="handleModalClose"
        >
          <template #default>
            <form @submit.prevent="saveDay" class="space-y-4">
              <div
                class="flex items-center justify-between p-3 bg-white/5 rounded-lg border border-white/10"
              >
                <div class="flex items-center space-x-2">
                  <font-awesome-icon
                    :icon="editForm.starred ? ['fas', 'star'] : ['far', 'star']"
                    :class="editForm.starred ? 'text-yellow-400' : 'text-white/40'"
                    class="w-5 h-5"
                  />
                  <span class="text-white/90">Mark as important</span>
                </div>
                <button
                  type="button"
                  @click="editForm.starred = !editForm.starred"
                  class="relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                  :class="editForm.starred ? 'bg-blue-600' : 'bg-white/10'"
                  role="switch"
                  :aria-checked="editForm.starred"
                >
                  <span
                    aria-hidden="true"
                    class="pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out"
                    :class="editForm.starred ? 'translate-x-5' : 'translate-x-0'"
                  ></span>
                </button>
              </div>

              <div>
                <label for="content-input" class="block text-sm font-medium text-white/70 mb-1">
                  Content
                </label>
                <MarkdownEditor
                  v-model="editForm.content"
                  placeholder="Write your day's story here..."
                  :min-height="200"
                />
              </div>

              <div>
                <label for="main-image-input" class="block text-sm font-medium text-white/70 mb-1">
                  Main Image
                </label>
                <div class="flex flex-col gap-3">
                  <button
                    v-if="editForm.mainImage"
                    type="button"
                    class="relative w-full h-56 md:h-72 cursor-pointer rounded-lg overflow-hidden bg-white/5 border border-white/10"
                    aria-label="View main image fullscreen"
                    @click="openImageFullscreen(editForm.mainImage)"
                  >
                    <DayImage
                      :src="editForm.mainImage"
                      alt="Main"
                      class="w-full h-full object-contain shrink-0"
                    />
                    <span
                      v-if="deferredUploads.isStaged(editForm.mainImage)"
                      class="absolute top-1.5 left-1.5 rounded-full bg-emerald-500/85 px-2 py-0.5 text-xs font-medium text-white"
                    >
                      New
                    </span>
                  </button>
                  <div
                    v-else
                    class="relative w-full h-40 md:h-56 rounded-lg overflow-hidden bg-white/5 border border-dashed border-white/20 flex items-center justify-center"
                  >
                    <input
                      type="file"
                      accept="image/*"
                      class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                      @change="handleMainImageUpload"
                    />
                    <span class="text-white/40 text-sm">Upload</span>
                  </div>
                  <div class="flex min-w-0 flex-col gap-2">
                    <p v-if="!editForm.mainImage" class="text-sm text-white/60">
                      Upload a main image for this day
                    </p>
                    <div class="flex flex-wrap gap-2">
                      <button
                        type="button"
                        class="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white/75 transition hover:bg-white/10 hover:text-white"
                        @click="mainImageInput?.click()"
                      >
                        <font-awesome-icon icon="pen" class="text-xs" />
                        <span>{{ editForm.mainImage ? 'Replace image' : 'Choose image' }}</span>
                      </button>
                      <input
                        type="file"
                        ref="mainImageInput"
                        accept="image/*"
                        class="hidden"
                        @change="handleMainImageUpload"
                      />
                      <button
                        type="button"
                        class="hidden touch:flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 text-sm text-white/75 transition hover:bg-white/10 hover:text-white"
                        @click="mainCameraInput?.click()"
                      >
                        <font-awesome-icon icon="camera" class="text-xs" />
                        <span>Take photo</span>
                      </button>
                      <input
                        type="file"
                        ref="mainCameraInput"
                        accept="image/*"
                        capture="environment"
                        class="hidden"
                        @change="handleMainImageUpload"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label
                  for="additional-images-input"
                  class="block text-sm font-medium text-white/70 mb-1"
                >
                  Additional Images
                </label>
                <div class="columns-2 sm:columns-3 md:columns-4 gap-3">
                  <div
                    v-for="(image, index) in editForm.images"
                    :key="index"
                    class="relative group mb-3 break-inside-avoid rounded-lg overflow-hidden border border-white/15 bg-white/5"
                  >
                    <button
                      type="button"
                      class="block w-full cursor-pointer"
                      :aria-label="`View image ${index + 1} fullscreen`"
                      @click="openImageFullscreen(image)"
                    >
                      <DayImage
                        :src="image"
                        :alt="`Image ${index + 1}`"
                        class="w-full h-auto shrink-0"
                      />
                    </button>
                    <span
                      v-if="deferredUploads.isStaged(image)"
                      class="pointer-events-none absolute top-1.5 left-1.5 rounded-full bg-emerald-500/85 px-2 py-0.5 text-xs font-medium text-white"
                    >
                      New
                    </span>
                    <button
                      type="button"
                      @click="removeImage(index)"
                      :aria-label="`Remove image ${index + 1}`"
                      class="absolute top-1.5 right-1.5 size-7 md:size-6 flex items-center justify-center bg-red-500/60 hover:bg-red-500/90 rounded-full opacity-0 group-hover:opacity-100 transition touch:opacity-100"
                    >
                      <font-awesome-icon icon="times" class="text-xs text-white" />
                    </button>
                  </div>
                </div>

                <div class="mt-3 flex flex-wrap gap-3">
                  <div
                    class="size-32 rounded-lg border-2 border-dashed border-white/20 flex flex-col items-center justify-center cursor-pointer hover:bg-white/5 transition-colors"
                    @click="triggerImageUpload"
                  >
                    <span class="text-white/40">+ Add Image</span>
                    <input
                      type="file"
                      ref="imageInput"
                      multiple
                      accept="image/*"
                      class="hidden"
                      @change="handleImageUpload"
                    />
                  </div>
                  <div
                    class="size-32 rounded-lg border-2 border-dashed border-white/20 hidden touch:flex flex-col items-center justify-center cursor-pointer hover:bg-white/5 transition-colors gap-1"
                    @click="additionalCameraInput?.click()"
                  >
                    <font-awesome-icon icon="camera" class="text-white/40" />
                    <span class="text-white/40 text-xs">Take photo</span>
                    <input
                      type="file"
                      ref="additionalCameraInput"
                      accept="image/*"
                      capture="environment"
                      class="hidden"
                      @change="handleImageUpload"
                    />
                  </div>
                </div>
              </div>

              <div ref="moreFieldsSection" class="scroll-mt-2">
                <button
                  type="button"
                  class="flex w-full cursor-pointer items-center justify-between p-3 bg-white/5 rounded-lg border border-white/10 text-white/90 hover:bg-white/10 transition-colors"
                  aria-controls="day-more-fields"
                  :aria-expanded="showMoreFields"
                  @click="showMoreFields = !showMoreFields"
                >
                  <span>More</span>
                  <font-awesome-icon
                    icon="chevron-down"
                    class="text-xs text-white/40 transition-transform duration-200"
                    :class="{ 'rotate-180': showMoreFields }"
                  />
                </button>

                <Transition
                  enter-active-class="overflow-hidden transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none"
                  enter-from-class="grid-rows-[0fr] opacity-0"
                  enter-to-class="grid-rows-[1fr] opacity-100"
                  leave-active-class="overflow-hidden transition-[grid-template-rows,opacity] duration-300 ease-in motion-reduce:transition-none"
                  leave-from-class="grid-rows-[1fr] opacity-100"
                  leave-to-class="grid-rows-[0fr] opacity-0"
                  @after-enter="scrollToMoreFields"
                >
                  <div v-show="showMoreFields" id="day-more-fields" class="grid">
                    <div class="min-h-0">
                      <div class="pt-4 space-y-4">
                        <div>
                          <label
                            for="description-input"
                            class="block text-sm font-medium text-white/70 mb-1"
                          >
                            Description
                          </label>
                          <input
                            v-model="editForm.description"
                            type="text"
                            class="w-full px-3 py-2.5 md:py-2 bg-white/5 border border-white/10 rounded-md text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                            placeholder="Add a short description"
                          />
                        </div>

                        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div id="country-input-container">
                            <label
                              for="country-input"
                              class="block text-sm font-medium text-white/70 mb-1"
                            >
                              Country
                            </label>
                            <LocationAutocomplete
                              v-model="editForm.country"
                              input-id="country-input"
                              placeholder="Search country..."
                              :icon="'globe'"
                              :show-country-code="true"
                              :full-width="true"
                              :fetch-items="fetchCountries"
                              @select="
                                (item) => {
                                  editForm.country = item.name
                                  editForm.countryId = item.id
                                  editForm.city = ''
                                  editForm.cityId = ''
                                }
                              "
                            />
                          </div>
                          <div id="city-input-container">
                            <label
                              for="city-input"
                              class="block text-sm font-medium text-white/70 mb-1"
                            >
                              City
                            </label>
                            <LocationAutocomplete
                              v-model="editForm.city"
                              input-id="city-input"
                              :placeholder="
                                editForm.country ? 'Search city...' : 'Select country first'
                              "
                              :icon="'map-marker-alt'"
                              :country-id="editForm.countryId || ''"
                              :disabled="!editForm.country"
                              :full-width="true"
                              :fetch-items="
                                (query: string, countryId?: string) =>
                                  fetchCities(query, countryId || '')
                              "
                              @select="
                                (item) => {
                                  editForm.city = item.name
                                  editForm.cityId = item.id
                                }
                              "
                            />
                          </div>
                        </div>

                        <div>
                          <label
                            for="tags-input"
                            class="block text-sm font-medium text-white/70 mb-1"
                          >
                            Tags
                          </label>
                          <TagSelector
                            v-model="editForm.tags"
                            :available-tags="tags"
                            :loading="isLoadingTags"
                            :error="tagsError"
                            placeholder="Add tags..."
                            allow-create
                            @tag-created="(tag) => tags.push(tag)"
                          />
                        </div>

                        <div>
                          <label class="block text-sm font-medium text-white/70 mb-1">
                            Trackables
                          </label>

                          <div
                            v-if="trackableTypesError"
                            class="p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-200 text-sm"
                          >
                            {{ trackableTypesError }}
                          </div>

                          <div
                            v-if="trackablesError"
                            class="p-3 bg-red-500/10 border border-red-500/20 rounded-lg text-red-200 text-sm"
                          >
                            {{ trackablesError }}
                          </div>

                          <div class="space-y-3">
                            <div id="trackable-type-select-container" class="min-w-0">
                              <label class="block text-xs font-medium text-white/60 mb-1">
                                Type
                              </label>
                              <div class="relative min-w-0">
                                <input
                                  ref="trackableTypeInputRef"
                                  v-model="trackableTypeSearchQuery"
                                  type="text"
                                  class="w-full px-3 py-2.5 md:py-2 bg-white/5 border border-white/10 rounded-md text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                  :placeholder="
                                    isLoadingTrackableTypes ? 'Loading types...' : 'Search type...'
                                  "
                                  :disabled="isLoadingTrackableTypes || !trackableTypes.length"
                                  @focus="isTrackableTypeDropdownOpen = true"
                                  @input="isTrackableTypeDropdownOpen = true"
                                />

                                <BaseAutocomplete
                                  :show="isTrackableTypeDropdownOpen"
                                  @update:show="onTrackableTypeDropdownShowUpdate"
                                  :items="filteredTrackableTypes"
                                  :loading="isLoadingTrackableTypes"
                                  :attach-to="trackableTypeInputRef"
                                  item-key="id"
                                  item-label="name"
                                  class="z-50"
                                  @select="selectTrackableType"
                                />
                              </div>
                            </div>

                            <div id="trackable-item-select-container" class="min-w-0">
                              <label class="block text-xs font-medium text-white/60 mb-1">
                                Item
                              </label>
                              <div class="relative min-w-0">
                                <input
                                  ref="trackableItemInputRef"
                                  v-model="trackableItemSearchQuery"
                                  type="text"
                                  class="w-full px-3 py-2.5 md:py-2 bg-white/5 border border-white/10 rounded-md text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                  :placeholder="
                                    !selectedTrackableTypeId
                                      ? 'Select type first'
                                      : isLoadingTrackables
                                        ? 'Loading items...'
                                        : 'Search item...'
                                  "
                                  :disabled="!selectedTrackableTypeId || isLoadingTrackables"
                                  @focus="isTrackableItemDropdownOpen = true"
                                  @input="isTrackableItemDropdownOpen = true"
                                />

                                <BaseAutocomplete
                                  :show="isTrackableItemDropdownOpen"
                                  @update:show="onTrackableItemDropdownShowUpdate"
                                  :items="filteredTrackableItems"
                                  :loading="isLoadingTrackables"
                                  :attach-to="trackableItemInputRef"
                                  item-key="id"
                                  item-label="title"
                                  class="z-50"
                                  @select="selectTrackableItem"
                                />
                              </div>
                            </div>

                            <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                              <div id="trackable-value-container" class="min-w-0">
                                <label class="block text-xs font-medium text-white/60 mb-1">
                                  Value
                                </label>
                                <input
                                  v-model.number="newTrackableValue"
                                  type="number"
                                  step="any"
                                  class="w-full px-3 py-2.5 md:py-2 bg-white/5 border border-white/10 rounded-md text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                  placeholder="Enter value"
                                />
                              </div>

                              <div class="md:col-span-2 min-w-0">
                                <label class="block text-xs font-medium text-white/60 mb-1">
                                  Description
                                </label>
                                <input
                                  v-model="newTrackableDescription"
                                  type="text"
                                  class="w-full px-3 py-2.5 md:py-2 bg-white/5 border border-white/10 rounded-md text-white placeholder-white/50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                                  placeholder="Optional"
                                />
                              </div>
                            </div>

                            <div
                              v-if="newTrackableItemId"
                              class="flex items-center gap-2 px-3 py-2 rounded-lg bg-blue-500/15 border border-blue-400/30 text-blue-200 text-xs"
                            >
                              <font-awesome-icon icon="pen" class="shrink-0" />
                              <span>
                                Editing — update the fields above, then click
                                <strong>Update Trackable</strong>
                                to save. Click
                                <strong>Cancel</strong>
                                to discard changes.
                              </span>
                            </div>

                            <div class="flex justify-end gap-2">
                              <MainButton
                                v-if="newTrackableItemId"
                                type="button"
                                variant="secondary"
                                @click="cancelEditTrackable"
                              >
                                Cancel
                              </MainButton>
                              <MainButton
                                type="button"
                                class="bg-blue-600"
                                @click="addTrackableProgress"
                              >
                                {{ newTrackableItemId ? 'Update Trackable' : 'Add Trackable' }}
                              </MainButton>
                            </div>
                          </div>

                          <div v-if="editForm.trackableProgresses.length" class="mt-3 space-y-2">
                            <div
                              v-for="p in editForm.trackableProgresses"
                              :key="p.trackableItemId"
                              class="flex items-center justify-between p-3 bg-white/5 rounded-lg border border-white/10"
                            >
                              <div class="min-w-0">
                                <div class="text-white/90 font-medium truncate">
                                  {{ trackableTitle(p.trackableItemId) }}
                                </div>
                                <div class="text-white/60 text-sm">
                                  {{ p.value }}
                                  <span v-if="p.description">- {{ p.description }}</span>
                                </div>
                              </div>
                              <div class="ml-3 flex items-center gap-2">
                                <button
                                  type="button"
                                  class="text-white/50 hover:text-white/80 transition-colors"
                                  @click="editTrackableProgress(p)"
                                  :aria-label="`Edit ${trackableTitle(p.trackableItemId)}`"
                                  title="Edit"
                                >
                                  <font-awesome-icon icon="pen" />
                                </button>
                                <button
                                  type="button"
                                  class="text-red-200/80 hover:text-red-200 transition-colors"
                                  @click="removeTrackableProgress(p.trackableItemId)"
                                  :aria-label="`Remove ${trackableTitle(p.trackableItemId)}`"
                                  title="Remove"
                                >
                                  <font-awesome-icon icon="times" />
                                </button>
                              </div>
                            </div>
                          </div>

                          <BaseBox v-else class="mt-3 text-white/50">No trackables added</BaseBox>
                        </div>
                      </div>
                    </div>
                  </div>
                </Transition>
              </div>
            </form>
          </template>

          <template #footer>
            <Transition
              mode="out-in"
              enter-active-class="transition duration-150 ease-out motion-reduce:transition-none"
              enter-from-class="translate-y-1 opacity-0"
              leave-active-class="transition duration-150 ease-in motion-reduce:transition-none"
              leave-to-class="-translate-y-1 opacity-0"
            >
              <div v-if="isConfirmingDiscard" class="flex items-center gap-2 md:justify-end">
                <span class="mr-auto text-sm text-white/70">
                  Revert your edits to the last saved version?
                </span>
                <button
                  type="button"
                  class="flex min-h-10 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 px-4 text-sm text-white/75 transition hover:bg-white/10 hover:text-white"
                  @click="isConfirmingDiscard = false"
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  class="flex min-h-10 cursor-pointer items-center justify-center rounded-lg border border-red-500/40 bg-red-500/25 px-4 text-sm text-red-100 transition hover:bg-red-500/35"
                  @click="discardChanges"
                >
                  Discard
                </button>
              </div>
              <div v-else class="flex gap-2 md:justify-end">
                <button
                  type="button"
                  class="flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 px-4 text-sm text-white/75 transition hover:bg-white/10 hover:text-white disabled:cursor-default disabled:opacity-40 md:flex-none"
                  :disabled="isSaving || !isFormDirty"
                  @click="requestDiscard"
                >
                  Discard changes
                </button>
                <button
                  type="button"
                  class="flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-[#0b0b0f] transition hover:bg-white/85 disabled:cursor-default disabled:opacity-60 md:flex-none"
                  :disabled="isSaving"
                  @click="saveDay"
                >
                  <font-awesome-icon v-if="isSaving" icon="spinner" class="animate-spin text-xs" />
                  Save changes
                </button>
              </div>
            </Transition>
          </template>
        </ModalWindow>
      </div>
    </div>

    <Transition
      name="fade"
      enter-active-class="transition-opacity duration-300"
      leave-active-class="transition-opacity duration-300"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <button
        v-if="showScrollTop"
        @click="scrollToTop"
        class="fixed bottom-[calc(var(--bottom-nav-total)+1rem)] md:bottom-8 left-1/2 -translate-x-1/2 size-11 md:size-auto flex items-center justify-center md:px-4 md:py-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-full md:rounded-lg shadow-lg transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] z-50 border border-white/20 cursor-pointer"
        title="Scroll to top"
        aria-label="Scroll to top"
      >
        <font-awesome-icon icon="arrow-up" class="md:mr-2" />
        <span class="hidden md:inline">Scroll to top</span>
      </button>
    </Transition>

    <Transition
      name="fade"
      enter-active-class="transition-opacity duration-300"
      leave-active-class="transition-opacity duration-300"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <button
        v-if="showGoToImages"
        @click="goToImages"
        class="fixed bottom-[calc(var(--bottom-nav-total)+1rem)] md:bottom-8 right-4 md:right-8 h-11 md:h-auto px-3.5 md:px-4 md:py-2 flex items-center gap-1.5 md:gap-2 bg-white/10 backdrop-blur-md text-white text-sm font-medium rounded-full md:rounded-lg shadow-lg transition-all duration-300 hover:bg-white/20 hover:scale-105 active:scale-[0.98] z-50 border border-white/20 cursor-pointer"
        title="Go to images"
        aria-label="Go to images"
      >
        <font-awesome-icon icon="arrow-down" class="text-xs" />
        <font-awesome-icon icon="images" />
        <span class="hidden md:inline">Go to images</span>
      </button>
    </Transition>

    <Teleport to="#modal">
      <Transition
        name="fade"
        enter-active-class="transition-opacity duration-300"
        leave-active-class="transition-opacity duration-300"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="fullscreenImage"
          class="fixed inset-0 z-60 bg-black flex items-center justify-center"
          @click="closeImageFullscreen"
        >
          <div class="relative flex h-[90dvh] w-[95vw] items-center justify-center p-4">
            <DayImage
              :src="fullscreenImage"
              :alt="day.city?.name || 'Day image'"
              class="max-w-full max-h-full w-auto h-auto shrink-0"
              @click.stop
            />
            <button
              @click="closeImageFullscreen"
              class="absolute top-4 right-4 text-white/70 hover:text-white transition-colors bg-black/50 p-2 rounded-full"
              aria-label="Close fullscreen"
              title="Close fullscreen"
            >
              <font-awesome-icon icon="times" class="h-6 w-6" />
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>
