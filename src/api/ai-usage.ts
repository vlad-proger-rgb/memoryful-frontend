import axios from '@/api/client'
import type { ApiResponse } from '@/types'
import type { AiUsage } from '@/types/ai'

export const aiUsageApi = {
  getMyUsage(): Promise<ApiResponse<AiUsage>> {
    return axios.get('/ai/usage/me')
  },
}

export default aiUsageApi
