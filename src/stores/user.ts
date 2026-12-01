import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import authApi from '@/api/auth'
import { cancelSessionRequests, setAuthToken } from '@/api/client'
import { useApiError, googleSignOut } from '@/composables'
import { resetUserStores } from '@/plugins/piniaSignOutReset'
import type { CityDetail, User, Token } from '@/types'

// Outlives sessionStorage, so a cold load knows whether a refresh cookie is worth asking for.
const SESSION_HINT_KEY = 'hasSession'

export const useUserStore = defineStore('user', () => {
  const { errorMessage, isLoading, withLoading } = useApiError()

  const user = ref<User>({
    city: {
      id: '',
      name: '',
    },
    country: {
      id: '',
      name: '',
      code: '',
    },
    email: '',
    firstName: '',
    bio: '',
  })

  const token = ref<Token | null>(null)

  function setUser(data: Partial<User>) {
    user.value = { ...user.value, ...data }
  }

  function setToken(tokenData: Token) {
    token.value = tokenData
    sessionStorage.setItem('accessToken', tokenData.accessToken)
    localStorage.setItem(SESSION_HINT_KEY, '1')
    setAuthToken(tokenData.accessToken)
  }

  function clearUser() {
    user.value = {
      city: {
        id: '',
        name: '',
      },
      country: {
        id: '',
        name: '',
        code: '',
      },
      email: '',
      firstName: '',
      bio: '',
    }
    token.value = null
    sessionStorage.removeItem('accessToken')
    localStorage.removeItem(SESSION_HINT_KEY)
    setAuthToken(null)
    googleSignOut()
    cancelSessionRequests()
    // After the canceled requests settle, so their handlers can't write into the reset stores.
    setTimeout(resetUserStores)
  }

  async function requestVerificationCode() {
    return await withLoading(async () => {
      const response = await authApi.requestVerificationCode(user.value.email)

      if (response.code === 200) {
        return true
      } else {
        errorMessage.value = response.msg || 'Failed to send verification code'
        return false
      }
    })
  }

  async function verifyCode(code: string): Promise<[boolean, boolean] | false> {
    const result = await withLoading(async () => {
      const response = await authApi.verifyCode(user.value.email, code)

      if ((response.code === 201 || response.code === 200) && response.data) {
        const accessToken = response.data.tokens?.accessToken
        if (!accessToken) {
          errorMessage.value = 'Login succeeded but no access token was returned'
          return [false, false] as [boolean, boolean]
        }

        setToken({
          accessToken: response.data.tokens.accessToken,
          tokenType: response.data.tokens.tokenType,
        })
        user.value.id = response.data.userId

        await fetchUserDetails()

        return [true, response.data.isNewUser] as [boolean, boolean]
      } else {
        errorMessage.value = response.msg || 'Code verification failed'
        return [false, false] as [boolean, boolean]
      }
    })

    if (result === false) {
      return [false, false]
    }

    return result
  }

  async function signInWithGoogle(credential: string): Promise<[boolean, boolean]> {
    const result = await withLoading(async () => {
      const response = await authApi.signInWithGoogle(credential)

      if ((response.code === 201 || response.code === 200) && response.data) {
        const accessToken = response.data.tokens?.accessToken
        if (!accessToken) {
          errorMessage.value = 'Sign-in succeeded but no access token was returned'
          return [false, false] as [boolean, boolean]
        }

        setToken({
          accessToken,
          tokenType: response.data.tokens.tokenType,
        })
        user.value.id = response.data.userId

        // The email is never typed on this path, so it arrives with the rest of the profile.
        await fetchUserDetails()

        return [true, response.data.isNewUser] as [boolean, boolean]
      } else {
        errorMessage.value = response.msg || 'Google sign-in failed'
        return [false, false] as [boolean, boolean]
      }
    })

    if (result === false) {
      return [false, false]
    }

    return result
  }

  async function fetchUserDetails() {
    if (!token.value) return false

    try {
      const response = await authApi.getUserDetails()
      if (response.code === 200 && response.data) {
        const normalized = {
          ...response.data,
          city: (response.data as unknown as { city?: User['city'] | null }).city ?? {
            id: '',
            name: '',
          },
          country: (response.data as unknown as { country?: User['country'] | null }).country ?? {
            id: '',
            name: '',
            code: '',
          },
        } as User

        setUser(normalized)
        return true
      }
      return false
    } catch (error) {
      console.error('Failed to fetch user details:', error)
      return false
    }
  }

  async function updateUserProfile() {
    return await withLoading(async () => {
      const userData: Partial<User> & { country?: User['country']; city?: User['city'] } = {
        firstName: user.value.firstName,
        bio: user.value.bio,
        photo: user.value.photo,
      }

      if (typeof user.value.age === 'number') {
        userData.age = user.value.age
      }

      if (user.value.country?.id) {
        userData.country = user.value.country
      }

      if (user.value.city?.id) {
        userData.city = user.value.city
      }

      const response = await authApi.updateUserProfile(userData)

      if (response.code === 200) {
        return true
      } else {
        errorMessage.value = response.msg || 'Failed to update profile'
        return false
      }
    })
  }

  async function logout() {
    try {
      await authApi.logout()
    } catch (error) {
      console.error('Logout error:', error)
    } finally {
      clearUser()
    }
  }

  async function initializeFromStorage() {
    const storedToken = sessionStorage.getItem('accessToken')

    if (storedToken) {
      setToken({
        accessToken: storedToken,
        tokenType: 'bearer',
      })
      if (await fetchUserDetails()) return
      clearUser()
      return
    }

    if (localStorage.getItem(SESSION_HINT_KEY) !== '1') return

    try {
      const refreshed = await authApi.refresh()
      if (refreshed.code === 200 && refreshed.data?.accessToken) {
        setToken({
          accessToken: refreshed.data.accessToken,
          tokenType: refreshed.data.tokenType ?? 'bearer',
        })
        if (await fetchUserDetails()) return
      }
    } catch {
      // No usable refresh cookie.
    }

    clearUser()
  }

  let sessionReady: Promise<void> | null = null

  function restoreSession() {
    if (!sessionReady) sessionReady = initializeFromStorage()
    return sessionReady
  }

  const isAuthenticated = computed(() => !!token.value)
  const isProfileComplete = computed(() => !!user.value.firstName && !!user.value.city?.id)

  // The API sends country beside city, never inside it, so a full city is assembled here
  const homeCity = computed<CityDetail>(() => ({
    id: user.value.city?.id || '',
    name: user.value.city?.name || '',
    country: user.value.country || { id: '', name: '', code: '' },
  }))

  return {
    user,
    homeCity,
    errorMessage,
    isLoading,
    setUser,
    clearUser,
    requestVerificationCode,
    verifyCode,
    signInWithGoogle,
    fetchUserDetails,
    updateUserProfile,
    logout,
    restoreSession,
    isAuthenticated,
    isProfileComplete,
  }
})
