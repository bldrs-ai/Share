import React from 'react'
import {render, screen} from '@testing-library/react'
import ShareMock from '../../ShareMock'
import AppsListing from './AppsListing'
import AppsRegistry from './AppsRegistry.json'
import {matchesAppQuery} from './appsQuery'


const APP = AppsRegistry.find((app) => app.appName === 'ExampleApp')


describe('matchesAppQuery', () => {
  it('matches every app on an empty or blank query', () => {
    expect(matchesAppQuery(APP, '')).toBe(true)
    expect(matchesAppQuery(APP, '   ')).toBe(true)
    expect(matchesAppQuery(APP)).toBe(true)
  })

  it('matches the name or the description, ignoring case and surrounding space', () => {
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, ' exampleapp ')).toBe(true)
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, 'LOGGER')).toBe(true)
    expect(matchesAppQuery({appName: 'ExampleApp', description: 'Events Logger'}, 'viewer')).toBe(false)
  })

  it('does not throw on an entry without a description', () => {
    expect(matchesAppQuery({appName: 'Bare'}, 'bare')).toBe(true)
    expect(matchesAppQuery({appName: 'Bare'}, 'x')).toBe(false)
  })
})


describe('AppsListing with a query', () => {
  it('lists every app without one, as the old shell\'s drawer does, and only matches with one', () => {
    const {rerender} = render(<ShareMock><AppsListing/></ShareMock>)
    expect(screen.getByText(APP.description)).toBeInTheDocument()
    rerender(<ShareMock><AppsListing query='no such app'/></ShareMock>)
    expect(screen.queryByText(APP.description)).toBeNull()
    rerender(<ShareMock><AppsListing query='logger'/></ShareMock>)
    expect(screen.getByText(APP.description)).toBeInTheDocument()
  })
})
